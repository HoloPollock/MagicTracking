import { readonly, ref, shallowRef } from 'vue'
import {
  bootstrapResponseSchema,
  updateNameResponseSchema,
  type BootstrapResponse,
} from '../../shared/contracts/bootstrap'
import { ApiError, apiRequest, reportAuthFailure } from '../lib/api'
import { authClient } from '../lib/auth'

/** `no-access`: signed in, but without an active team membership. */
export type SessionStatus = 'loading' | 'ready' | 'unauthenticated' | 'no-access' | 'failed'

const status = ref<SessionStatus>('loading')
const bootstrap = shallowRef<BootstrapResponse | null>(null)
const clearers = new Set<() => void>()
let request: Promise<SessionStatus> | null = null
// Bumped whenever private state is cleared, so a bootstrap that answers afterwards is ignored.
let generation = 0

/** Long enough for a cold serverless start; a stalled load ends in the "Try again" state. */
export const BOOTSTRAP_TIMEOUT_MS = 15_000

/** Fetches the bootstrap once per page load; concurrent callers share the request. */
export function loadSession(): Promise<SessionStatus> {
  const started = generation
  request ??= apiRequest('/bootstrap', {
    schema: bootstrapResponseSchema,
    timeoutMs: BOOTSTRAP_TIMEOUT_MS,
  }).then(
    (data) => {
      if (started !== generation) return request ?? status.value // a newer load decides
      bootstrap.value = data
      return (status.value = 'ready')
    },
    (error: unknown) => {
      if (started !== generation) return request ?? status.value
      if (error instanceof ApiError && error.code === 'unauthenticated') {
        return (status.value = 'unauthenticated')
      }
      // The bootstrap needs no role, so a `forbidden` here can only mean no active membership.
      if (error instanceof ApiError && ['access_removed', 'forbidden'].includes(error.code)) {
        return (status.value = 'no-access')
      }
      request = null // let "Try again" make a fresh request
      return (status.value = 'failed')
    },
  )
  return request
}

/** Private data held elsewhere (caches, remembered values) registers its reset here. */
export function onClearPrivateState(clear: () => void): () => void {
  clearers.add(clear)
  return () => clearers.delete(clear)
}

/** Forgets everything private: on sign-out, a lost session, or lost team access. */
export function clearPrivateState(next: 'unauthenticated' | 'no-access') {
  generation++
  request = null
  bootstrap.value = null
  status.value = next
  for (const clear of clearers) clear()
}

/** Ends the session on the server, and forgets private data here even if that request fails. */
export async function signOut() {
  await authClient.signOut().catch(() => undefined)
  clearPrivateState('unauthenticated')
}

/** Re-runs the bootstrap after a failed load. */
export function retrySession() {
  if (status.value === 'failed') status.value = 'loading'
  return loadSession()
}

/**
 * Re-reads the bootstrap after the viewer's own role changed, so capabilities follow it. A newer
 * load wins. A lost session or lost access ends the session like any request; any other failure
 * keeps the current session (the change itself already succeeded).
 */
export async function refreshSession() {
  const started = ++generation
  request = null
  try {
    const data = await apiRequest('/bootstrap', {
      schema: bootstrapResponseSchema,
      timeoutMs: BOOTSTRAP_TIMEOUT_MS,
    })
    if (started === generation) bootstrap.value = data
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    // `unauthenticated` and `access_removed` already went to the handler; a bootstrap `forbidden`
    // also means no active membership (see loadSession).
    if (error.code === 'forbidden') reportAuthFailure('access_removed')
  }
}

/**
 * `PATCH /me/name`: renames the viewer, then swaps the returned viewer into the bootstrap so every
 * place showing the viewer's name updates at once. Throws ApiError like any request.
 */
export async function updateName(displayName: string) {
  const viewer = await apiRequest('/me/name', {
    method: 'PATCH',
    body: { displayName },
    schema: updateNameResponseSchema,
    timeoutMs: 15_000,
  })
  // Only into the same viewer's session: a sign-out meanwhile leaves nothing to update.
  if (bootstrap.value?.viewer.membershipId === viewer.membershipId)
    bootstrap.value = { ...bootstrap.value, viewer }
  return viewer
}

export function useSession() {
  return { status: readonly(status), bootstrap: readonly(bootstrap) }
}

/** Test-only: forget the page-load state. */
export function resetSessionForTests() {
  status.value = 'loading'
  bootstrap.value = null
  request = null
  generation++
  // Run the clearers rather than dropping them: modules register theirs once, at import.
  for (const clear of clearers) clear()
}

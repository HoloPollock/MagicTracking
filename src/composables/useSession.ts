import { readonly, ref, shallowRef, type InjectionKey, type ShallowRef } from 'vue'
import {
  bootstrapResponseSchema,
  updateNameResponseSchema,
  type BootstrapResponse,
} from '../../shared/contracts/bootstrap'
import { ApiError, apiRequest, reportAuthFailure, teamPath } from '../lib/api'
import { authClient } from '../lib/auth'
import { localStore } from '../lib/storage'
import { teamsResponseSchema, type TeamsResponse } from '../../shared/contracts/teams'

/**
 * `no-access`: signed in, but without an active team membership. `team-not-found` and
 * `team-removed`: the route's team is not one of the viewer's (404) or the viewer was removed (403).
 */
export type SessionStatus =
  | 'loading'
  | 'ready'
  | 'unauthenticated'
  | 'no-access'
  | 'team-not-found'
  | 'team-removed'
  | 'failed'

const status = ref<SessionStatus>('loading')
const bootstrap = shallowRef<BootstrapResponse | null>(null)
const privateClearers = new Set<() => void>()
const teamClearers = new Set<() => void>()
let request: Promise<SessionStatus> | null = null
/** The team the bootstrap (and every registered team cache) belongs to. */
let team: string | null = null
// Bumped whenever private or team state is cleared, so a bootstrap that answers afterwards is ignored.
let generation = 0

/** Long enough for a cold serverless start; a stalled load ends in the "Try again" state. */
export const BOOTSTRAP_TIMEOUT_MS = 15_000

/** The last team used on this device; only a landing hint, the server never reads it (MULTI_TEAM §2). */
export const LAST_TEAM_KEY = 'mt:last-team'
onClearPrivateState(() => localStore.removeByPrefix(LAST_TEAM_KEY))

const askedAgain = new Set<string>()
onClearPrivateState(() => askedAgain.clear())

/** True once per team: a second automatic try could loop if the server's answers disagree (#760). */
export function mayAskAgain(teamId: string) {
  return !askedAgain.has(teamId) && !!askedAgain.add(teamId)
}

/** The team the loaded (or loading) bootstrap is for, or null before the first team page. */
export function sessionTeam() {
  return team
}

/**
 * Fetches a team's bootstrap once; concurrent callers share the request. Another team than the
 * loaded one first clears every team cache (MULTI_TEAM §8): the route guard waits for pending
 * writes before calling this for a new team.
 */
export function loadSession(teamId: string): Promise<SessionStatus> {
  if (teamId !== team) resetTeam(teamId, 'loading')
  const started = generation
  request ??= apiRequest(teamPath('/bootstrap', teamId), {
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
      if (error instanceof ApiError) {
        if (error.code === 'unauthenticated') {
          clearPrivateState('unauthenticated')
          return status.value
        }
        // Asked again on the next visit, so access restored meanwhile shows without a reload.
        request = null
        if (error.code === 'not_found') return (status.value = 'team-not-found')
        // The bootstrap needs no role, so a `forbidden` here also means no active membership.
        if (['access_removed', 'forbidden'].includes(error.code)) {
          return (status.value = 'team-removed')
        }
      }
      request = null // let "Try again" make a fresh request
      return (status.value = 'failed')
    },
  )
  return request
}

/**
 * `GET /teams`: the viewer's active teams, oldest membership first, and the global flags. Not
 * cached: it is read rarely.
 */
export function loadTeamList() {
  return apiRequest('/teams', { schema: teamsResponseSchema, timeoutMs: BOOTSTRAP_TIMEOUT_MS })
}

/** The app shell's `GET /teams` answer for the pages in it; null until it loads, or if it fails. */
export const TEAM_LIST: InjectionKey<Readonly<ShallowRef<TeamsResponse | null>>> =
  Symbol('team list')

/** Just the teams from `GET /teams`. */
export async function loadTeams() {
  return (await loadTeamList()).teams
}

/** Data held elsewhere that is private to the signed-in user, not to one team, registers its reset here. */
export function onClearPrivateState(clear: () => void): () => void {
  privateClearers.add(clear)
  return () => privateClearers.delete(clear)
}

/** Caches holding one team's data register their reset here; it also runs on sign-out. */
export function onClearTeamState(clear: () => void): () => void {
  teamClearers.add(clear)
  return () => teamClearers.delete(clear)
}

/** Drops the bootstrap and every team cache; late reads from the old team are ignored. */
function resetTeam(next: string | null, nextStatus: SessionStatus) {
  // Without a team, the caches were already cleared when the last one was dropped; the first team
  // after a join keeps the logger's welcome.
  const hadTeam = team !== null
  generation++
  request = null
  bootstrap.value = null
  team = next
  status.value = nextStatus
  if (hadTeam || next === null) for (const clear of teamClearers) clear()
}

/** Forgets everything private: on sign-out, a lost session, or lost team access. */
export function clearPrivateState(next: 'unauthenticated' | 'no-access') {
  resetTeam(null, next)
  for (const clear of privateClearers) clear()
}

/** The viewer lost access to the current team mid-visit: show its access-removed page in place. */
export function markTeamRemoved() {
  if (team !== null) resetTeam(team, 'team-removed')
}

/** The viewer left the current team: drop it and its caches like a switch away, staying signed in. */
export function forgetTeam() {
  if (team !== null) resetTeam(null, 'loading')
}

/** Forgets a team that a dropped switch was loading, so its late answer never shows on `teamId`'s page. */
export function dropOtherTeam(teamId: string) {
  // Null after sign-out or leaving a team: nothing to bring back.
  if (team !== null && team !== teamId) resetTeam(teamId, 'loading')
}

/** The landing redirect couldn't read the teams list: show "Try again". */
export function markLandingFailed() {
  resetTeam(null, 'failed')
}

let signingOut: Promise<ApiError | null> | null = null
/** Ends the session on the server, and forgets private data here even if that fails, which it returns. */
export function signOut(): Promise<ApiError | null> {
  signingOut ??= authClient
    .signOut()
    .then(
      () => null,
      (error: ApiError) => error,
    )
    .finally(() => {
      signingOut = null
      clearPrivateState('unauthenticated')
    })
  return signingOut
}

/** Mockup 826: a sign-out answered sooner than this shows nothing in between. */
export const SIGN_OUT_QUIET_MS = 400
const signingOutShown = ref(false)
/** Set from a page's Sign out until the server answers, also once it has run out. */
let quietTimer: ReturnType<typeof setTimeout> | undefined

/**
 * `signOut` for a page's own Sign out button: a slow answer replaces the page with "Signing out…".
 * It stays until `hideSigningOut`, so the page that was hidden never comes back before the next one.
 */
export function signOutFromPage(): Promise<ApiError | null> {
  quietTimer = setTimeout(() => {
    signingOutShown.value = true
    clearPrivateState('unauthenticated')
  }, SIGN_OUT_QUIET_MS)
  return signOut().finally(endPagePress)
}

function endPagePress() {
  clearTimeout(quietTimer)
  quietTimer = undefined
}

/** A page's Sign out was pressed and the server hasn't answered. "Try again" (mockup 809) isn't one. */
export function signOutPending() {
  return quietTimer !== undefined
}

export function hideSigningOut() {
  signingOutShown.value = false
}

export function leaveFailedState() {
  if (status.value === 'failed') status.value = 'loading'
}

/**
 * Re-reads the bootstrap after the viewer's own role or a feature flag changed. A load already in
 * flight brings the same news, and a newer one wins. A lost session or lost access ends the session
 * like any request; any other failure keeps the current session.
 */
export async function refreshSession() {
  if (!team || status.value !== 'ready') return
  const asked = team
  const started = ++generation
  request = null
  try {
    const data = await apiRequest(teamPath('/bootstrap', asked), {
      schema: bootstrapResponseSchema,
      timeoutMs: BOOTSTRAP_TIMEOUT_MS,
    })
    if (started === generation) bootstrap.value = data
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    // `unauthenticated` and `access_removed` already went to the handler; a bootstrap `forbidden`
    // also means no active membership (see loadSession).
    if (error.code === 'forbidden') reportAuthFailure('access_removed', asked)
  }
}

/**
 * `PATCH /me/name`: renames the viewer, then swaps the returned viewer into the bootstrap so every
 * place showing the viewer's name updates at once. Throws ApiError like any request.
 */
export async function updateName(displayName: string) {
  const viewer = await apiRequest(teamPath('/me/name'), {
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
  return {
    status: readonly(status),
    bootstrap: readonly(bootstrap),
    signingOutShown: readonly(signingOutShown),
  }
}

/** Test-only: forget the page-load state. */
export function resetSessionForTests() {
  status.value = 'loading'
  bootstrap.value = null
  request = null
  signingOut = null
  endPagePress()
  signingOutShown.value = false
  team = null
  generation++
  // Run the clearers rather than dropping them: modules register theirs once, at import.
  for (const clear of [...teamClearers, ...privateClearers]) clear()
}

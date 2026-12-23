import { computed, onScopeDispose, ref, shallowRef } from 'vue'
import { z } from 'zod'
import {
  createInviteResponseSchema,
  inviteListResponseSchema,
  LAST_ADMIN,
  memberListResponseSchema,
  memberSchema,
  type CreateInviteRequest,
  type Invite,
  type Member,
  type UpdateMemberRequest,
} from '../../shared/contracts/team'
import { ApiError, apiRequest, reportAuthFailure, teamPath } from '../lib/api'
import { SAVE_TIMEOUT_MS } from './useMatchDraft'
import { LOAD_TIMEOUT_MS } from './useResults'
import { localStore } from '../lib/storage'
import {
  forgetTeam,
  LAST_TEAM_KEY,
  onClearTeamState,
  refreshSession,
  sessionTeam,
  useSession,
} from './useSession'

export type TeamWriteResult = { ok: true } | { ok: false; error: ApiError; lastAdmin: boolean }

/** `<origin>/join#<token>`: the token stays in the fragment, so no request or Referer sees it (#159). */
export const inviteLink = (token: string) => `${window.location.origin}/join#${token}`

/**
 * The team page's one data owner (mockup 95): the roster and, for team sharers and admins, the
 * invite links the server lets them see. Every write refreshes both. Page-scoped.
 */
export function useTeam(canInvite: () => boolean) {
  const members = shallowRef<Member[]>([])
  const invites = shallowRef<Invite[]>([])
  const status = ref<'loading' | 'ready' | 'failed'>('loading')
  let current: AbortController | null = null
  onScopeDispose(() => current?.abort())
  onScopeDispose(
    onClearTeamState(() => {
      current?.abort()
      members.value = []
      invites.value = []
      status.value = 'loading' // the skeleton, not an empty roster, while the app navigates away
    }),
  )

  /** A newer load cancels an older one; once the page shows, a failed refresh keeps it. */
  async function load() {
    current?.abort()
    const controller = (current = new AbortController())
    const get = <S extends z.ZodType>(path: string, schema: S) =>
      apiRequest(teamPath(path), { schema, signal: controller.signal, timeoutMs: LOAD_TIMEOUT_MS })
    try {
      const [roster, links] = await Promise.all([
        get('/members', memberListResponseSchema),
        canInvite() ? get('/invites', inviteListResponseSchema) : { invites: [] },
      ])
      members.value = roster.members
      invites.value = links.invites
      status.value = 'ready'
    } catch (error) {
      if (controller.signal.aborted) return
      if (!(error instanceof ApiError)) throw error
      if (status.value !== 'ready') status.value = 'failed'
    }
  }

  const failure = (error: unknown): Extract<TeamWriteResult, { ok: false }> => {
    if (!(error instanceof ApiError)) throw error
    const lastAdmin = Object.values(error.fieldErrors ?? {}).some((problems) =>
      problems.some((p) => p.code === LAST_ADMIN),
    )
    return { ok: false, error, lastAdmin }
  }
  async function write(run: () => Promise<unknown>): Promise<TeamWriteResult> {
    try {
      await run()
    } catch (error) {
      const result = failure(error)
      // The server may have acted without its answer arriving, e.g. saved a link nobody has seen.
      if (result.error.code === 'network_error') void load()
      return result
    }
    await load()
    return { ok: true }
  }

  /**
   * Creates a link and returns it for the caller to show once. The token is never kept here,
   * so closing the sheet that shows it is the end of it.
   */
  async function createInvite(
    expiresIn: CreateInviteRequest['expiresIn'],
  ): Promise<{ ok: true; link: string; invite: Invite } | Extract<TeamWriteResult, { ok: false }>> {
    let created: z.infer<typeof createInviteResponseSchema> | undefined
    const result = await write(async () => {
      created = await apiRequest(teamPath('/invites'), {
        method: 'POST',
        body: { expiresIn },
        schema: createInviteResponseSchema,
        timeoutMs: SAVE_TIMEOUT_MS,
      })
    })
    if (!result.ok) return result
    const { token, ...invite } = created!
    return { ok: true, link: inviteLink(token), invite }
  }

  /** Revoking is idempotent on the server (204). */
  const revokeInvite = (invite: Pick<Invite, 'id'>) =>
    write(() =>
      apiRequest(teamPath(`/invites/${encodeURIComponent(invite.id)}`), {
        method: 'DELETE',
        schema: z.undefined(),
        timeoutMs: SAVE_TIMEOUT_MS,
      }),
    )

  /**
   * A role change, removal, or restore. Changing your own role re-runs the bootstrap so the
   * page's capabilities match; removing yourself ends access (FRONTEND_ARCHITECTURE §7).
   */
  async function updateMember(member: Member, change: UpdateMemberRequest) {
    const send = () =>
      apiRequest(teamPath(`/members/${encodeURIComponent(member.membershipId)}`), {
        method: 'PATCH',
        body: change,
        schema: memberSchema,
        timeoutMs: SAVE_TIMEOUT_MS,
      })
    if (!member.isSelf) return write(send)
    // Capabilities first, so the reload asks only for what the new role may see.
    const refresh = async () => {
      await refreshSession()
      if (useSession().status.value === 'ready') await load() // the refresh may have ended access
    }
    try {
      await send()
    } catch (error) {
      const result = failure(error)
      if (result.error.code === 'network_error') void refresh() // as in write()
      return result
    }
    if ('status' in change && change.status === 'removed') {
      // Shows this team's access-removed page, as any request that finds access gone.
      reportAuthFailure('access_removed')
    } else {
      await refresh()
    }
    return { ok: true } as const
  }

  /**
   * `DELETE /teams/:teamId/me` (MULTI_TEAM §4). On success the team and its caches are dropped as on
   * a switch, and `mt:last-team` no longer points at it; the caller then sends the viewer on.
   */
  async function leave(): Promise<TeamWriteResult> {
    const left = sessionTeam()
    try {
      await apiRequest(teamPath('/me'), {
        method: 'DELETE',
        schema: z.undefined(),
        timeoutMs: SAVE_TIMEOUT_MS,
      })
    } catch (error) {
      return failure(error)
    }
    if (left && localStore.get(LAST_TEAM_KEY) === left) localStore.removeByPrefix(LAST_TEAM_KEY)
    forgetTeam()
    return { ok: true }
  }

  return { members, invites, status, load, createInvite, revokeInvite, updateMember, leave }
}

/**
 * The teammate picker's roster (#421): loaded on first use, once per page, so a routine log makes
 * no extra request. A failed load can be retried by calling `load` again. Page-scoped.
 */
export function useTeammates() {
  const roster = shallowRef<Member[] | null>(null)
  const failed = ref(false)
  const controller = new AbortController()
  let pending: Promise<void> | null = null
  /** Bumped on private-state clear, so a load started before it can't write the old roster back. */
  let generation = 0
  onScopeDispose(() => controller.abort())
  onScopeDispose(
    onClearTeamState(() => {
      generation++
      roster.value = null
      failed.value = false
      pending = null
    }),
  )

  function load() {
    const started = generation
    pending ??= apiRequest(teamPath('/members'), {
      schema: memberListResponseSchema,
      signal: controller.signal,
      timeoutMs: LOAD_TIMEOUT_MS,
    }).then(
      ({ members }) => {
        if (started !== generation) return
        roster.value = members
        failed.value = false
      },
      (error: unknown) => {
        if (controller.signal.aborted || started !== generation) return
        failed.value = true
        pending = null // the next open retries
        if (!(error instanceof ApiError)) throw error
      },
    )
    return pending
  }

  /** Active members other than the viewer, A–Z by display name (mockup #417). */
  const teammates = computed(() =>
    (roster.value ?? [])
      .filter((m) => m.status === 'active' && !m.isSelf)
      .sort((a, b) => a.displayName.localeCompare(b.displayName)),
  )
  /** Left or erased: not an active member. Unknown (false) until the roster has loaded. */
  const isFormer = (membershipId: string) =>
    !!roster.value &&
    !roster.value.some((m) => m.membershipId === membershipId && m.status === 'active')

  const status = computed(() => (roster.value ? 'ready' : failed.value ? 'failed' : 'loading'))

  return { status, teammates, isFormer, load }
}

export type Teammates = ReturnType<typeof useTeammates>

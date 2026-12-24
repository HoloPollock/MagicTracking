// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Invite, Member } from '../../../shared/contracts/team'
import { useTeam } from '../../../src/composables/useTeam'
import { setAuthFailureHandler } from '../../../src/lib/api'
import { clearPrivateState } from '../../../src/composables/useSession'
import { bootstrapFixture, readySession, API_PREFIX } from './session-fixture'

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
const member = (n: number, over: Partial<Member> = {}): Member => ({
  membershipId: id(n),
  displayName: `Player ${n}`,
  role: 'member',
  status: 'active',
  removedAt: null,
  isSelf: false,
  ...over,
})
const invite: Invite = {
  id: id(9),
  creator: { membershipId: id(1), displayName: 'Player 1' },
  status: 'active',
  expiresAt: null,
  createdAt: '2026-12-05T06:00:00.000Z',
  revokedAt: null,
}
const TOKEN = 'q7Hf2abcdefghijklmnopqrstuvwxyz0123456789ABC'
const json = (status: number, body: unknown) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
const lastAdmin = () =>
  json(422, {
    error: {
      code: 'validation_failed',
      message: 'x',
      requestId: 'r',
      fieldErrors: { role: [{ code: 'last_admin', message: 'Keep an admin.' }] },
    },
  })

function stub(route: (method: string, path: string) => Response | undefined) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const path = url.replace(API_PREFIX, '')
    const res = route(method, path)
    if (res) return res
    if (path === '/members') return json(200, { members: [member(1), member(2)] })
    if (path === '/invites') return json(200, { invites: [invite] })
    if (path === '/bootstrap') return json(200, bootstrapFixture)
    throw new Error(`unexpected ${method} ${path}`)
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}
const paths = (fetch: ReturnType<typeof stub>) =>
  fetch.mock.calls.map(
    ([u, init]) => `${init?.method ?? 'GET'} ${String(u).replace(API_PREFIX, '')}`,
  )
afterEach(() => vi.unstubAllGlobals())

describe('team data', () => {
  it('loads the roster, and invites only for someone who can invite', async () => {
    const fetch = stub(() => undefined)
    const member = useTeam(() => false)
    await member.load()
    expect(paths(fetch)).toEqual(['GET /members'])
    expect(member.invites.value).toEqual([])
    const sharer = useTeam(() => true)
    await sharer.load()
    expect(sharer.status.value).toBe('ready')
    expect(sharer.invites.value).toEqual([invite])
  })

  it('forgets the roster and links when private state is cleared', async () => {
    stub(() => undefined)
    const team = useTeam(() => true)
    await team.load()
    expect(team.members.value).not.toEqual([])
    clearPrivateState('unauthenticated')
    expect(team.members.value).toEqual([])
    expect(team.invites.value).toEqual([])
  })

  it('reports a failed first load, and keeps the page when a refresh fails', async () => {
    let up = false
    stub(() =>
      up ? undefined : json(500, { error: { code: 'internal', message: 'x', requestId: 'r' } }),
    )
    const team = useTeam(() => true)
    await team.load()
    expect(team.status.value).toBe('failed')
    up = true
    await team.load()
    up = false
    await team.load()
    expect(team.status.value).toBe('ready')
    expect(team.members.value).toHaveLength(2)
  })

  it('returns a created link as <origin>/join#<token> and keeps the token out of its state', async () => {
    const fetch = stub((m, p) =>
      m === 'POST' && p === '/invites' ? json(201, { ...invite, token: TOKEN }) : undefined,
    )
    const team = useTeam(() => true)
    await team.load()
    const result = await team.createInvite('never')
    expect(result).toMatchObject({ ok: true, link: `${window.location.origin}/join#${TOKEN}` })
    expect(
      JSON.parse(String(fetch.mock.calls.find(([, i]) => i?.method === 'POST')![1]!.body)),
    ).toEqual({
      expiresIn: 'never',
    })
    expect(JSON.stringify([team.invites.value, team.members.value])).not.toContain(TOKEN)
    expect(paths(fetch).at(-1)).toBe('GET /invites') // the list refreshed
  })

  it('revokes with DELETE and refreshes', async () => {
    const fetch = stub((m) => (m === 'DELETE' ? json(204, null) : undefined))
    const team = useTeam(() => true)
    expect(await team.revokeInvite(invite)).toEqual({ ok: true })
    expect(paths(fetch)).toEqual([`DELETE /invites/${id(9)}`, 'GET /members', 'GET /invites'])
  })

  it('flags a last-admin refusal and changes nothing', async () => {
    const fetch = stub((m) => (m === 'PATCH' ? lastAdmin() : undefined))
    const team = useTeam(() => true)
    const result = await team.updateMember(member(1, { role: 'admin' }), { role: 'member' })
    expect(result).toMatchObject({ ok: false, lastAdmin: true })
    expect(paths(fetch)).toEqual([`PATCH /members/${id(1)}`])
  })

  it('re-runs the bootstrap after changing your own role', async () => {
    await readySession()
    const fetch = stub((m) => (m === 'PATCH' ? json(200, member(1, { isSelf: true })) : undefined))
    const team = useTeam(() => true)
    await team.updateMember(member(1, { role: 'admin', isSelf: true }), { role: 'member' })
    expect(paths(fetch)).toContain('GET /bootstrap')
  })

  it('re-runs the bootstrap when your own role change gets no answer: it may have saved', async () => {
    await readySession()
    const fetch = stub((m) => {
      if (m === 'PATCH') throw new TypeError('Failed to fetch')
      return undefined
    })
    const team = useTeam(() => true)
    const result = await team.updateMember(member(1, { role: 'admin', isSelf: true }), {
      role: 'member',
    })
    expect(result).toMatchObject({ ok: false, error: { code: 'network_error' } })
    await vi.waitFor(() => expect(paths(fetch).at(-1)).toBe('GET /invites'))
    expect(paths(fetch)).toContain('GET /bootstrap')
  })

  describe.each([
    [
      'network_error',
      () => {
        throw new TypeError('Failed to fetch')
      },
    ],
    ['bad_response', () => new Response('<h1>Bad gateway</h1>', { status: 502 })],
  ] as [string, () => Response][])('a change that may have saved: %s (#573)', (code, answer) => {
    it.each<[string, (t: ReturnType<typeof useTeam>) => Promise<unknown>]>([
      ['create an invite', (t) => t.createInvite('never')],
      ['revoke an invite', (t) => t.revokeInvite(invite)],
      ['change a role', (t) => t.updateMember(member(1), { role: 'admin' })],
      ['remove a member', (t) => t.updateMember(member(1), { status: 'removed' })],
      ['restore a member', (t) => t.updateMember(member(1), { status: 'active' })],
    ])('%s: reports the failure and refreshes in the background', async (_, run) => {
      const fetch = stub((m) => (m === 'GET' ? undefined : answer()))
      const team = useTeam(() => true)
      expect(await run(team)).toMatchObject({ ok: false, error: { code } })
      await vi.waitFor(() => expect(team.members.value).toHaveLength(2))
      expect(paths(fetch).slice(1)).toEqual(['GET /members', 'GET /invites'])
    })
  })

  it('re-runs the bootstrap when the answer to your own role change is unreadable', async () => {
    await readySession()
    const fetch = stub((m) => (m === 'PATCH' ? new Response('<h1>', { status: 502 }) : undefined))
    const team = useTeam(() => true)
    await team.updateMember(member(1, { role: 'admin', isSelf: true }), { role: 'member' })
    await vi.waitFor(() => expect(paths(fetch).at(-1)).toBe('GET /invites'))
    expect(paths(fetch)).toContain('GET /bootstrap')
  })

  it.each([403, 409, 422])('refreshes nothing after an ordinary %i refusal', async (status) => {
    const code = { 403: 'forbidden', 409: 'in_use', 422: 'validation_failed' }[status]
    const fetch = stub((m) =>
      m === 'GET' ? undefined : json(status, { error: { code, message: 'x', requestId: 'r' } }),
    )
    const team = useTeam(() => true)
    expect(await team.revokeInvite(invite)).toMatchObject({ ok: false, error: { code } })
    expect(await team.updateMember(member(1, { isSelf: true }), { role: 'member' })).toMatchObject({
      ok: false,
      error: { code },
    })
    expect(paths(fetch)).toEqual([`DELETE /invites/${id(9)}`, `PATCH /members/${id(1)}`])
  })

  it('ends access after removing yourself, the same way a lost-access request does', async () => {
    await readySession()
    const handler = vi.fn()
    setAuthFailureHandler(handler)
    stub((m) =>
      m === 'PATCH' ? json(200, member(1, { isSelf: true, status: 'removed' })) : undefined,
    )
    const team = useTeam(() => true)
    await team.updateMember(member(1, { isSelf: true }), { status: 'removed' })
    setAuthFailureHandler(undefined)
    expect(handler).toHaveBeenCalledOnce()
    expect(handler.mock.calls[0]![0]).toBe('access_removed')
  })
})

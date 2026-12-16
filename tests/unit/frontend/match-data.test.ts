import { effectScope, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ListedMatch } from '../../../shared/contracts/matches'
import { useMatch } from '../../../src/composables/useMatch'
import { TEAM_API } from './session-fixture'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const match = (id: string): ListedMatch => ({
  id,
  reporter: { membershipId: 'm1', displayName: 'Sam' },
  deck: { id: 'd1', name: 'Rakdos Midrange' },
  format: 'pioneer',
  ownArchetype: { id: 'a1', displayName: 'Rakdos Midrange' },
  opponent: { kind: 'unknown' },
  mode: 'match_only',
  games: [],
  outcome: 'W',
  note: null,
  opponentMember: null,
  loggedAt: '2026-12-02T20:10:00.000Z',
  updatedAt: '2026-12-02T20:10:00.000Z',
  version: 1,
  isOwn: true,
})
const flush = async () => {
  for (let i = 0; i < 5; i++) await nextTick()
  await new Promise((r) => setTimeout(r, 0))
}
afterEach(() => vi.unstubAllGlobals())

function run(id: () => string) {
  const scope = effectScope()
  return scope.run(() => useMatch(id))!
}

describe('useMatch', () => {
  it('loads a match by id', async () => {
    const fetch = vi.fn<(url: string) => Promise<Response>>(async () => json(200, match('x1')))
    vi.stubGlobal('fetch', fetch)
    const m = run(() => 'x1')
    expect(m.status.value).toBe('loading')
    await flush()
    expect(m.status.value).toBe('ready')
    expect(m.match.value?.id).toBe('x1')
    expect(fetch.mock.calls[0]![0]).toBe(`${TEAM_API}/matches/x1`)
  })

  it('treats a 404 as not found and anything else as a failure', async () => {
    vi.stubGlobal('fetch', async () =>
      json(404, { error: { code: 'not_found', message: 'x', requestId: 'r' } }),
    )
    const missing = run(() => 'gone')
    await flush()
    expect(missing.status.value).toBe('not_found')

    vi.stubGlobal('fetch', async () => new Response('<html>', { status: 502 }))
    const broken = run(() => 'x1')
    await flush()
    expect(broken.status.value).toBe('failed')
  })

  it('ignores the answer for an id it has moved on from', async () => {
    const answers: Record<string, (r: Response) => void> = {}
    vi.stubGlobal(
      'fetch',
      (url: string, init: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          answers[url] = resolve
          init.signal?.addEventListener('abort', () => reject(init.signal!.reason))
        }),
    )
    const id = ref('x1')
    const m = run(() => id.value)
    id.value = 'x2'
    await flush()
    answers[`${TEAM_API}/matches/x2`]!(json(200, match('x2')))
    await flush()
    expect(m.match.value?.id).toBe('x2')
  })

  it('deletes with DELETE and reports a failure', async () => {
    const fetch = vi.fn(async (_u: string, init?: RequestInit) =>
      init?.method === 'DELETE' ? new Response(null, { status: 204 }) : json(200, match('x1')),
    )
    vi.stubGlobal('fetch', fetch)
    const m = run(() => 'x1')
    await flush()
    expect(await m.remove('gone')).toEqual({ ok: true })
    expect(fetch.mock.calls[1]![1]?.method).toBe('DELETE')

    vi.stubGlobal('fetch', async () =>
      json(403, { error: { code: 'forbidden', message: 'Not yours.', requestId: 'r' } }),
    )
    const res = await m.remove('gone')
    expect(res.ok).toBe(false)
  })
})

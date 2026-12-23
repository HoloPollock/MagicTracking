import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import type { TeamDeck } from '../../../shared/contracts/decks'
import { useDecks } from '../../../src/composables/useDecks'
import { SAVE_TIMEOUT_MS } from '../../../src/composables/useMatchDraft'
import { API_PREFIX, TEAM_API } from './session-fixture'

const me = 'm-me'
const deck = (id: string, owner: string, archivedAt: string | null = null): TeamDeck => ({
  id,
  name: `Deck ${id}`,
  format: 'pioneer',
  archetype: { id: 'a1', displayName: 'Rakdos Midrange' },
  owner: { membershipId: owner, displayName: owner, formerMember: false },
  archivedAt,
  hasMatches: false,
  matchCount: 0,
  version: 2,
})
/** Writes return a plain `Deck` (no `formerMember` on the owner, no `matchCount`). */
const saved = (id: string) => {
  const { owner, matchCount, ...rest } = deck(id, me)
  void matchCount
  return { ...rest, owner: { membershipId: owner.membershipId, displayName: owner.displayName } }
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const apiError = (status: number, code: string, fieldErrors?: object) =>
  json(status, {
    error: { code, message: 'x', requestId: 'r', ...(fieldErrors && { fieldErrors }) },
  })

function stub(route: (method: string, path: string) => Response) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) =>
    route(init?.method ?? 'GET', url.replace(API_PREFIX, '')),
  )
  vi.stubGlobal('fetch', fetch)
  return fetch
}
afterEach(() => vi.unstubAllGlobals())

describe('decks data', () => {
  const list = [
    deck('d1', me),
    deck('d2', me, '2026-12-01T00:00:00Z'),
    deck('d3', 'm-sam'),
    deck('d4', 'm-sam', '2026-12-01T00:00:00Z'),
  ]

  it('groups own, own archived, and teammates’ active decks', async () => {
    stub(() => json(200, { decks: list }))
    const d = useDecks(() => me)
    await d.load()
    expect(d.status.value).toBe('ready')
    expect(d.own.value.map((x) => x.id)).toEqual(['d1'])
    expect(d.ownArchived.value.map((x) => x.id)).toEqual(['d2'])
    expect(d.team.value.map((x) => x.id)).toEqual(['d3'])
  })

  it('refreshes the list after a write', async () => {
    const fetch = stub((method) =>
      method === 'POST' ? json(201, saved('d9')) : json(200, { decks: list }),
    )
    const d = useDecks(() => me)
    const res = await d.create({ name: 'New', format: 'pioneer', archetypeId: 'a1' })
    expect(res).toMatchObject({ ok: true, deck: { id: 'd9' } })
    expect(fetch.mock.calls.map(([u, i]) => `${i?.method ?? 'GET'} ${u}`)).toEqual([
      `POST ${TEAM_API}/decks`,
      `GET ${TEAM_API}/decks`,
    ])
  })

  it('archives with the current version', async () => {
    const fetch = stub((method) =>
      method === 'PATCH' ? json(200, saved('d1')) : json(200, { decks: list }),
    )
    const d = useDecks(() => me)
    await d.setArchived({ id: 'd1', version: 2 }, true)
    expect(JSON.parse(fetch.mock.calls[0]![1]!.body as string)).toEqual({
      archived: true,
      version: 2,
    })
  })

  it('flags a stale edit so the page can offer a reload', async () => {
    stub(() => apiError(409, 'stale_edit'))
    const d = useDecks(() => me)
    const res = await d.edit({ id: 'd1' }, { name: 'X', archetypeId: 'a1', version: 1 })
    expect(res).toMatchObject({ ok: false, error: { code: 'stale_edit' } })
    expect(d.stale.value).toBe(true)
  })

  it('reports a delete refused because the deck has matches', async () => {
    stub(() => apiError(409, 'in_use', { id: [{ code: 'deck_has_matches', message: 'x' }] }))
    const d = useDecks(() => me)
    const res = await d.remove({ id: 'd1' })
    expect(res.ok).toBe(false)
    expect(!res.ok && res.error.fieldErrors?.id?.[0]?.code).toBe('deck_has_matches')
  })

  it('deletes a deck (204, no body) and refreshes', async () => {
    const fetch = stub((method) =>
      method === 'DELETE' ? new Response(null, { status: 204 }) : json(200, { decks: list }),
    )
    const d = useDecks(() => me)
    expect(await d.remove({ id: 'd1' })).toEqual({ ok: true })
    expect(fetch.mock.calls.map(([u, i]) => `${i?.method ?? 'GET'} ${u}`)).toEqual([
      `DELETE ${TEAM_API}/decks/d1`,
      `GET ${TEAM_API}/decks`,
    ])
  })

  it('keeps the shown list when the refresh after a write fails', async () => {
    let down = false
    stub((method) => {
      if (method === 'PATCH') return json(200, saved('d1'))
      return down ? apiError(503, 'unavailable') : json(200, { decks: list })
    })
    const d = useDecks(() => me)
    await d.load()
    down = true
    const res = await d.setArchived({ id: 'd1', version: 2 }, true)
    expect(res.ok).toBe(true)
    expect(d.status.value).toBe('ready')
    expect(d.own.value.map((x) => x.id)).toEqual(['d1'])
  })

  it('keeps the newest list when an older load answers late', async () => {
    const answers: ((r: Response) => void)[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_u: string, init?: RequestInit) =>
          new Promise<Response>((resolve, reject) => {
            answers.push(resolve)
            init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
          }),
      ),
    )
    const d = useDecks(() => me)
    const first = d.load()
    const second = d.load()
    answers[1]!(json(200, { decks: [deck('new', me)] }))
    await second
    await first
    expect(d.own.value.map((x) => x.id)).toEqual(['new'])
  })

  it('does not count a failed list load as a write that may have saved', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    const d = useDecks(() => me)
    expect(await d.load()).toBe(false)
    expect(d.unanswered.value).toBeNull()
  })

  it('ends a load as not current when the page goes away', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_u: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
          }),
      ),
    )
    const scope = effectScope()
    const load = scope.run(() => useDecks(() => me).load())
    scope.stop()
    expect(await load).toBe(false)
  })
})

describe('decks data: a write the server never answers (#568)', () => {
  afterEach(() => vi.restoreAllMocks())

  type Decks = ReturnType<typeof useDecks>
  const target = { id: 'd1', version: 2 }
  const body = { name: 'X', archetypeId: 'a1' }
  const writes: [name: string, run: (d: Decks) => Promise<unknown>][] = [
    ['create', (d) => d.create({ ...body, format: 'pioneer' })],
    ['edit', (d) => d.edit(target, { ...body, version: 2 })],
    ['archive', (d) => d.setArchived(target, true)],
    ['unarchive', (d) => d.setArchived(target, false)],
    ['delete', (d) => d.remove(target)],
  ]

  it.each(writes)('%s: gives up at the save timeout, then refreshes the list', async (_, run) => {
    const expiry = new AbortController()
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) =>
      ms === SAVE_TIMEOUT_MS ? expiry.signal : new AbortController().signal,
    )
    const reads = vi.fn(() => json(200, { decks: [deck('d9', me)] }))
    const fetch = vi.fn((_url: string, init?: RequestInit) =>
      (init?.method ?? 'GET') === 'GET'
        ? Promise.resolve(reads())
        : new Promise<Response>((_resolve, reject) => {
            init!.signal?.addEventListener('abort', () => reject(init!.signal!.reason))
          }),
    )
    vi.stubGlobal('fetch', fetch)
    const d = useDecks(() => me)
    const result = run(d)
    expect(fetch).toHaveBeenCalledOnce()
    expiry.abort(new DOMException('The operation timed out.', 'TimeoutError'))
    expect(await result).toMatchObject({ ok: false, error: { code: 'network_error' } })
    expect(d.unanswered.value).not.toBeNull()
    await vi.waitFor(() => expect(d.own.value.map((x) => x.id)).toEqual(['d9']))
  })
})

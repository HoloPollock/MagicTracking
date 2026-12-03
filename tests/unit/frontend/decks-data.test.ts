import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TeamDeck } from '../../../shared/contracts/decks'
import { createArchetype, loadCatalog, seedCatalog } from '../../../src/composables/useArchetypes'
import { useDecks } from '../../../src/composables/useDecks'
import { clearPrivateState } from '../../../src/composables/useSession'

const me = 'm-me'
const deck = (id: string, owner: string, archivedAt: string | null = null): TeamDeck => ({
  id,
  name: `Deck ${id}`,
  format: 'pioneer',
  archetype: { id: 'a1', displayName: 'Rakdos Midrange' },
  owner: { membershipId: owner, displayName: owner, formerMember: false },
  archivedAt,
  hasMatches: false,
  version: 2,
})
/** Writes return a plain `Deck` (no `formerMember` on the owner). */
const saved = (id: string) => {
  const { owner, ...rest } = deck(id, me)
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
    route(init?.method ?? 'GET', url.replace('/api/v1', '')),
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
      'POST /api/v1/decks',
      'GET /api/v1/decks',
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
})

describe('archetype catalogs', () => {
  const arch = (id: string, displayName: string) => ({
    id,
    format: 'modern' as const,
    displayName,
    canonicalId: id,
  })

  it('loads a format once for concurrent callers and reuses a seeded one', async () => {
    clearPrivateState('unauthenticated')
    const fetch = stub(() => json(200, { archetypes: [arch('m1', 'Murktide')] }))
    const [a, b] = await Promise.all([loadCatalog('modern'), loadCatalog('modern')])
    expect(a).toBe(b)
    expect(fetch).toHaveBeenCalledOnce()
    expect(fetch.mock.calls[0]![0]).toBe('/api/v1/archetypes?format=modern')

    seedCatalog('pioneer', [])
    await loadCatalog('pioneer')
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('adds a created archetype to the catalog, and reuses an existing one by name', async () => {
    clearPrivateState('unauthenticated')
    seedCatalog('modern', [arch('m1', 'Murktide')])
    stub((method) =>
      method === 'POST'
        ? json(201, { archetype: arch('m2', 'Rhinos'), created: true })
        : json(500, {}),
    )
    expect(await createArchetype('modern', ' Rhinos ')).toMatchObject({ id: 'm2' })
    expect((await loadCatalog('modern')).map((a) => a.id)).toEqual(['m1', 'm2'])

    stub(() => json(200, { archetype: arch('m1', 'Murktide'), created: false }))
    expect(await createArchetype('modern', 'murktide')).toMatchObject({ id: 'm1' })
    expect((await loadCatalog('modern')).map((a) => a.id)).toEqual(['m1', 'm2'])
  })

  it('forgets catalogs when private state is cleared', async () => {
    seedCatalog('standard', [arch('s1', 'Domain')])
    clearPrivateState('unauthenticated')
    const fetch = stub(() => json(200, { archetypes: [] }))
    await loadCatalog('standard')
    expect(fetch).toHaveBeenCalledOnce()
  })
})

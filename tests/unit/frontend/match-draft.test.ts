import { afterEach, describe, expect, it, vi } from 'vitest'
import { useMatchDraft } from '../../../src/composables/useMatchDraft'

const pioneer = { id: 'd1', format: 'pioneer' as const }
const modern = { id: 'd2', format: 'modern' as const }
const boros = { kind: 'known' as const, archetype: { id: 'a1', displayName: 'Boros Convoke' } }

const savedMatch = {
  id: 'm1',
  reporter: { membershipId: 'p1', displayName: 'Sam' },
  deck: { id: 'd1', name: 'Rakdos' },
  format: 'pioneer',
  ownArchetype: { id: 'a0', displayName: 'Rakdos Midrange' },
  opponent: { kind: 'known', archetype: { id: 'a1', displayName: 'Boros Convoke' } },
  mode: 'games',
  games: ['W', 'W'],
  outcome: 'W',
  note: null,
  loggedAt: '2026-12-03T06:00:00Z',
  updatedAt: '2026-12-03T06:00:00Z',
  version: 0,
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function stubSaves(...responses: (() => Response)[]) {
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () =>
    responses.shift()!(),
  )
  vi.stubGlobal('fetch', fetch)
  const keys = () =>
    fetch.mock.calls.map(([, init]) => JSON.parse(init.body as string).idempotencyKey as string)
  return { fetch, keys }
}

function readyDraft() {
  const draft = useMatchDraft()
  draft.selectDeck(pioneer)
  draft.selectOpponent(boros)
  draft.addGame('W')
  draft.addGame('W')
  return draft
}

afterEach(() => vi.unstubAllGlobals())

describe('match draft', () => {
  it('stops adding games once either side has two wins', () => {
    const draft = useMatchDraft()
    draft.addGame('W')
    draft.addGame('L')
    draft.addGame('L')
    expect(draft.canAdd.value).toBe(false)
    draft.addGame('W')
    expect(draft.games.value).toEqual(['W', 'L', 'L'])
    expect(draft.preview.value).toMatchObject({ ok: true, outcome: 'L' })
  })

  it('allows draws past three games', () => {
    const draft = useMatchDraft()
    for (const g of ['W', 'D', 'L', 'D'] as const) draft.addGame(g)
    expect(draft.games.value).toHaveLength(4)
    expect(draft.canAdd.value).toBe(true)
  })

  it('blocks a tied sequence until the draw is confirmed, and an edit asks again', async () => {
    stubSaves(() => json(201, { ...savedMatch, games: ['W', 'L'], outcome: 'D' }))
    const draft = useMatchDraft()
    draft.selectDeck(pioneer)
    draft.selectOpponent(boros)
    draft.addGame('W')
    draft.addGame('L')

    expect(draft.needsDrawConfirmation.value).toBe(true)
    expect(await draft.save()).toBeNull()
    expect(draft.fieldErrors.value).toHaveProperty('drawConfirmed')

    draft.confirmDraw()
    expect(draft.preview.value).toMatchObject({ ok: true, outcome: 'D' })
    draft.addGame('D')
    expect(draft.drawConfirmed.value).toBe(false)
  })

  it('clears the opponent when the deck changes format, and keeps results and note', () => {
    const draft = readyDraft()
    draft.setNote('mulled to 5')
    draft.selectDeck({ id: 'd3', format: 'pioneer' })
    expect(draft.opponent.value).toEqual(boros)

    draft.selectDeck(modern)
    expect(draft.opponent.value).toBeNull()
    expect(draft.games.value).toEqual(['W', 'W'])
    expect(draft.note.value).toBe('mulled to 5')
  })

  it('asks for deck and opponent before saving', async () => {
    const { fetch } = stubSaves()
    const draft = useMatchDraft()
    draft.addGame('W')
    expect(await draft.save()).toBeNull()
    expect(Object.keys(draft.fieldErrors.value).sort()).toEqual(['deckId', 'opponent'])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('keeps the draft on failure and retries with the same submission id', async () => {
    const { keys } = stubSaves(
      () => {
        throw new TypeError('offline')
      },
      () => json(201, savedMatch),
    )
    const draft = readyDraft()

    expect(await draft.save()).toBeNull()
    expect(draft.failed.value).toMatchObject({ code: 'network_error' })
    expect(draft.games.value).toEqual(['W', 'W'])
    expect(draft.opponent.value).toEqual(boros)

    expect(await draft.save()).toMatchObject({ id: 'm1' })
    expect(keys()[0]).toBe(keys()[1])
    expect(keys()[0]).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('uses a new submission id after the draft is edited', async () => {
    const { keys } = stubSaves(
      () => json(500, { error: { code: 'internal', message: 'x', requestId: 'r' } }),
      () => json(201, savedMatch),
    )
    const draft = readyDraft()
    await draft.save()
    draft.setNote('edited after the failure')
    await draft.save()

    expect(keys()[0]).not.toBe(keys()[1])
  })

  it('on success keeps the deck and clears opponent, results, confirmation, and note', async () => {
    stubSaves(
      () => json(201, savedMatch),
      () => json(201, savedMatch),
    )
    const draft = readyDraft()
    draft.setNote('good game')

    expect(await draft.save()).toMatchObject({ id: 'm1' })
    expect(draft.deck.value).toEqual(pioneer)
    expect(draft.opponent.value).toBeNull()
    expect(draft.games.value).toEqual([])
    expect(draft.drawConfirmed.value).toBe(false)
    expect(draft.note.value).toBe('')
    expect(draft.isEmpty.value).toBe(true)
  })

  it('locks the draft and ignores repeat saves while pending', async () => {
    let answer!: (res: Response) => void
    const fetch = vi.fn(() => new Promise<Response>((r) => (answer = r)))
    vi.stubGlobal('fetch', fetch)
    const draft = readyDraft()

    const first = draft.save()
    expect(draft.pending.value).toBe(true)
    expect(await draft.save()).toBeNull()
    draft.setNote('typed while saving')
    draft.removeGame(0)

    answer(json(201, savedMatch))
    await first
    expect(fetch).toHaveBeenCalledOnce()
    expect(draft.pending.value).toBe(false)
  })

  it('sends Unknown and match-only results in the contract shape', async () => {
    const { fetch } = stubSaves(() => json(201, { ...savedMatch, mode: 'match_only', games: [] }))
    const draft = useMatchDraft()
    draft.selectDeck(pioneer)
    draft.selectOpponent({ kind: 'unknown' })
    draft.setMode('match_only')
    draft.setOutcome('L')
    await draft.save()

    const body = JSON.parse(fetch.mock.calls[0]![1].body as string)
    expect(body).toMatchObject({
      deckId: 'd1',
      opponent: { kind: 'unknown' },
      result: { mode: 'match_only', outcome: 'L' },
    })
    expect(body).not.toHaveProperty('note')
  })
})

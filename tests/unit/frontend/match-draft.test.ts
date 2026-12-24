import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { listedMatchSchema } from '../../../shared/contracts/matches'
import { SAVE_TIMEOUT_MS, useMatchDraft } from '../../../src/composables/useMatchDraft'
import { useOpponentCatalog } from '../../../src/composables/useMatchForm'
import { TEAM_API } from './session-fixture'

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
  opponentMember: null,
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

describe('the opponent picker of a draft', () => {
  // `inert` already keeps the player out while a save waits; this is the guard behind it.
  it('creates no archetype while a save is pending', async () => {
    const creates: unknown[] = []
    let answerSave!: (answer: Response) => void
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url === `${TEAM_API}/matches`) return new Promise((resolve) => (answerSave = resolve))
      if (init?.method !== 'POST') return json(200, { archetypes: [] })
      creates.push(JSON.parse(init.body as string))
      return json(500, {})
    })
    const draft = readyDraft()
    const scope = effectScope()
    const picker = scope.run(() => useOpponentCatalog(() => 'pioneer', draft))!
    const saving = draft.save()
    expect(draft.pending.value).toBe(true)
    await picker.create('Rhinos')
    expect(creates).toEqual([])

    answerSave(json(201, savedMatch))
    await saving
    await picker.create('Rhinos')
    expect(creates).toEqual([{ format: 'pioneer', displayName: 'Rhinos' }])
    scope.stop()
  })
})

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
    stubSaves()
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

  it('ends a stalled save as a retryable failure with the same submission id', async () => {
    const signals: (AbortSignal | null | undefined)[] = []
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      signals.push(init.signal)
      throw new DOMException('The operation timed out.', 'TimeoutError')
    })
    vi.stubGlobal('fetch', fetch)
    const draft = readyDraft()

    expect(await draft.save()).toBeNull()
    expect(draft.pending.value).toBe(false)
    expect(draft.failed.value).toMatchObject({ code: 'network_error' })
    expect(signals[0]).toBeInstanceOf(AbortSignal)
    expect(SAVE_TIMEOUT_MS).toBe(15_000)

    await draft.save()
    const keys = fetch.mock.calls.map(([, init]) => JSON.parse(init.body as string).idempotencyKey)
    expect(keys[0]).toBe(keys[1])
  })

  it('clears a field error once that field is edited, and only that one', async () => {
    stubSaves()
    const draft = useMatchDraft()
    draft.addGame('W')
    await draft.save()
    expect(Object.keys(draft.fieldErrors.value).sort()).toEqual(['deckId', 'opponent'])

    draft.selectOpponent(boros)
    expect(Object.keys(draft.fieldErrors.value)).toEqual(['deckId'])
  })

  it('asks for draw confirmation again after a game is removed', () => {
    const draft = useMatchDraft()
    for (const g of ['W', 'L', 'D'] as const) draft.addGame(g)
    draft.confirmDraw()
    draft.removeGame(2)
    expect(draft.drawConfirmed.value).toBe(false)
    expect(draft.needsDrawConfirmation.value).toBe(true)
  })

  it('keeps an opponent chosen before the first deck', () => {
    const draft = useMatchDraft()
    draft.selectOpponent(boros)
    draft.selectDeck(modern)
    expect(draft.opponent.value).toEqual(boros)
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
    const { keys } = stubSaves(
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
    expect(draft.mode.value).toBe('games')
    expect(draft.isEmpty.value).toBe(true)

    // An identical next match is a new match, so it must not reuse the first one's id.
    draft.selectOpponent(boros)
    draft.addGame('W')
    draft.addGame('W')
    await draft.save()
    expect(keys()[1]).not.toBe(keys()[0])
  })

  it('locks the draft and ignores repeat saves while pending', async () => {
    let answer!: (res: Response) => void
    const fetch = vi.fn(() => new Promise<Response>((r) => (answer = r)))
    vi.stubGlobal('fetch', fetch)
    const draft = readyDraft()
    draft.setNote('before save')

    const first = draft.save()
    expect(draft.pending.value).toBe(true)
    expect(await draft.save()).toBeNull()
    draft.setNote('typed while saving')
    draft.addGame('L')
    draft.removeGame(0)
    draft.selectOpponent({ kind: 'unknown' })
    draft.selectDeck(modern)
    draft.setMode('match_only')
    const untouched = {
      deck: pioneer,
      opponent: boros,
      games: ['W', 'W'],
      note: 'before save',
      mode: 'games',
    }
    const snapshot = () => ({
      deck: draft.deck.value,
      opponent: draft.opponent.value,
      games: draft.games.value,
      note: draft.note.value,
      mode: draft.mode.value,
    })
    expect(snapshot()).toEqual(untouched)

    // A failure keeps the draft, so any edit that slipped past the lock would show here.
    answer(json(500, { error: { code: 'internal', message: 'x', requestId: 'r' } }))
    expect(await first).toBeNull()
    expect(fetch).toHaveBeenCalledOnce()
    expect(draft.pending.value).toBe(false)
    expect(snapshot()).toEqual(untouched)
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

describe('match draft: teammate opponent (#421)', () => {
  const priya = { membershipId: 'p2', displayName: 'Priya Nair' }

  it('sends the teammate, keeps it across a deck change and a failed save, and clears it on success', async () => {
    const { fetch } = stubSaves(
      () => json(503, { error: { code: 'unavailable', message: 'x', requestId: 'r' } }),
      () => json(201, { ...savedMatch, opponentMember: priya }),
    )
    const draft = readyDraft()
    draft.selectTeammate(priya)
    draft.selectDeck(modern) // another format clears the opponent, never the teammate
    expect(draft.teammate.value).toEqual(priya)
    draft.selectOpponent(boros)

    expect(await draft.save()).toBeNull()
    expect(draft.teammate.value).toEqual(priya)
    expect(await draft.save()).toMatchObject({ opponentMember: priya })
    const sent = JSON.parse(String(fetch.mock.calls[1]![1].body))
    expect(sent.opponentMember).toBe('p2')
    expect(draft.teammate.value).toBeNull()
    expect(draft.isEmpty.value).toBe(true)
  })

  it('omits opponentMember when no teammate is chosen, and counts a teammate as draft content', async () => {
    const { fetch } = stubSaves(() => json(201, savedMatch))
    const draft = useMatchDraft()
    draft.selectTeammate(priya)
    expect(draft.isEmpty.value).toBe(false)
    draft.clearTeammate()
    expect(draft.isEmpty.value).toBe(true)
    draft.selectDeck(pioneer)
    draft.selectOpponent(boros)
    draft.addGame('W')
    draft.addGame('W')
    await draft.save()
    expect(JSON.parse(String(fetch.mock.calls[0]![1].body))).not.toHaveProperty('opponentMember')
  })

  it('clears a teammate field error once the teammate changes', async () => {
    stubSaves(() =>
      json(422, {
        error: {
          code: 'validation_failed',
          message: 'x',
          requestId: 'r',
          fieldErrors: { opponentMember: [{ code: 'opponent_member_invalid', message: 'x' }] },
        },
      }),
    )
    const draft = readyDraft()
    draft.selectTeammate(priya)
    await draft.save()
    expect(draft.fieldErrors.value).toHaveProperty('opponentMember')
    draft.clearTeammate()
    expect(draft.fieldErrors.value).not.toHaveProperty('opponentMember')
  })
})

describe('useMatchDraft: edit mode', () => {
  const editing = listedMatchSchema.parse({ ...savedMatch, note: 'Kept', version: 4, isOwn: true })

  it('is dirty only while it differs from the saved match', () => {
    const draft = useMatchDraft(editing)
    expect(draft.isDirty.value).toBe(false)
    draft.removeGame(1)
    expect(draft.isDirty.value).toBe(true)
    draft.addGame('W')
    expect(draft.isDirty.value).toBe(false)
    draft.setNote('Kept  ')
    expect(draft.isDirty.value).toBe(false) // the server trims, so trailing spaces aren't a change
  })

  it('PATCHes the match without a deck or idempotency key, clearing a removed note', async () => {
    const { fetch } = stubSaves(() => json(200, { ...editing, note: null, version: 5 }))
    const draft = useMatchDraft(editing)
    draft.setNote('')
    const saved = await draft.saveEdit()
    expect(saved?.version).toBe(5)
    const [url, init] = fetch.mock.calls[0]!
    expect(url).toBe(`${TEAM_API}/matches/m1`)
    expect(init.method).toBe('PATCH')
    expect(JSON.parse(String(init.body))).toEqual({
      opponent: { kind: 'known', archetypeId: 'a1' },
      result: { mode: 'games', games: ['W', 'W'], drawConfirmed: false },
      version: 4,
    })
  })

  it('starts from the stored teammate, is dirty once it changes, and sends a replacement or a clear', async () => {
    const jordan = { membershipId: 'p3', displayName: 'Jordan Lee' }
    const withTeammate = listedMatchSchema.parse({ ...editing, opponentMember: jordan })
    const { fetch } = stubSaves(
      () => json(200, { ...withTeammate, version: 5 }),
      () => json(200, { ...withTeammate, version: 5 }),
    )
    const draft = useMatchDraft(withTeammate)
    expect(draft.teammate.value).toEqual(jordan)
    expect(draft.isDirty.value).toBe(false)
    draft.selectTeammate({ membershipId: 'p2', displayName: 'Priya Nair' })
    expect(draft.isDirty.value).toBe(true)
    await draft.saveEdit()
    expect(JSON.parse(String(fetch.mock.calls[0]![1].body)).opponentMember).toBe('p2')
    draft.clearTeammate()
    await draft.saveEdit()
    expect(JSON.parse(String(fetch.mock.calls[1]![1].body))).not.toHaveProperty('opponentMember')
  })
})

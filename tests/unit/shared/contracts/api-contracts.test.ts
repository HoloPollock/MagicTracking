import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  archetypeSchema,
  createArchetypeRequestSchema,
  createArchetypeResponseSchema,
  listArchetypesQuerySchema,
  listArchetypesResponseSchema,
} from '../../../../shared/contracts/archetypes'
import {
  bootstrapResponseSchema,
  preferencesRequestSchema,
} from '../../../../shared/contracts/bootstrap'
import { FORMATS, formatSchema } from '../../../../shared/contracts/common'
import { ERROR_STATUS, errorBodySchema } from '../../../../shared/contracts/errors'
import {
  DECK_HAS_MATCHES,
  DECK_NAME_MAX,
  createDeckRequestSchema,
  archiveDeckRequestSchema,
  deckSchema,
  editDeckRequestSchema,
  listDecksResponseSchema,
  patchDeckRequestSchema,
} from '../../../../shared/contracts/decks'
import {
  NOTE_MAX,
  createMatchRequestSchema,
  editMatchRequestSchema,
  matchResponseSchema,
  matchSchema,
} from '../../../../shared/contracts/matches'
import {
  matchupsResponseSchema,
  playersResponseSchema,
  summaryResponseSchema,
  teammateGamesQuerySchema,
} from '../../../../shared/contracts/reports'

const ts = '2026-12-02T20:00:00.000Z'
const archetype = { id: 'a1', format: 'modern', displayName: 'Burn', canonicalId: 'a1' } as const
const deck = {
  id: 'd1',
  name: 'Boros Burn',
  format: 'modern',
  archetype: { id: 'a1', displayName: 'Burn' },
  owner: { membershipId: 'm1', displayName: 'Sam' },
  archivedAt: null,
  hasMatches: true,
  version: 3,
} as const
const createMatch = {
  deckId: 'd1',
  opponent: { kind: 'known', archetypeId: 'a2' },
  result: { mode: 'games', games: ['W', 'L', 'W'] },
  note: 'Close game three',
  idempotencyKey: '7f3c2a3e-4b1d-4c6e-9a2f-1d2e3f4a5b6c',
} as const
const editMatch = {
  opponent: createMatch.opponent,
  result: createMatch.result,
  note: createMatch.note,
  version: 4,
}
const match = {
  id: 'x1',
  reporter: { membershipId: 'm1', displayName: 'Sam' },
  deck: { id: 'd1', name: 'Boros Burn' },
  format: 'modern',
  ownArchetype: { id: 'a1', displayName: 'Burn' },
  opponent: { kind: 'unknown' },
  mode: 'match_only',
  games: [],
  outcome: 'D',
  note: null,
  opponentMember: null,
  platform: null,
  playContext: null,
  playDraw: null,
  loggedAt: ts,
  updatedAt: ts,
  version: 1,
} as const

const ok = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: unknown) =>
  expect(schema.safeParse(value).success).toBe(true)
const bad = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: unknown) =>
  expect(schema.safeParse(value).success).toBe(false)

describe('valid examples of every request and response parse', () => {
  it('bootstrap and preferences', () => {
    ok(bootstrapResponseSchema, {
      viewer: { membershipId: 'm1', displayName: 'Sam', role: 'team_sharer' },
      team: { name: 'Test Team' },
      capabilities: {
        canInvite: true,
        canManageMembers: false,
        canManageArchetypes: false,
        canManageSeasons: false,
      },
      formats: Object.entries(FORMATS).map(([key, label]) => ({ key, label })),
      decks: [deck],
      rememberedDeckId: 'd1',
      archetypes: [archetype],
      flags: { example: true, matchDetails: false, seasons: false },
    })
    ok(bootstrapResponseSchema, {
      viewer: { membershipId: 'm1', displayName: 'Sam', role: 'member' },
      team: { name: 'Test Team' },
      capabilities: {
        canInvite: false,
        canManageMembers: false,
        canManageArchetypes: false,
        canManageSeasons: false,
      },
      formats: [],
      decks: [],
      rememberedDeckId: null,
      archetypes: [],
      flags: { example: false, matchDetails: false, seasons: false },
    })
    ok(preferencesRequestSchema, { lastDeckId: 'd1' })
  })

  it('decks and archetypes', () => {
    ok(createDeckRequestSchema, { name: 'Boros Burn', format: 'pioneer', archetypeId: 'a1' })
    ok(editDeckRequestSchema, { name: 'Boros Burn v2', archetypeId: 'a1', version: 3 })
    ok(deckSchema, deck)
    ok(deckSchema, { ...deck, archivedAt: ts, hasMatches: false })
    ok(archetypeSchema, archetype)
    ok(createArchetypeRequestSchema, { format: 'standard', displayName: 'Domain Ramp' })
  })

  it('matches', () => {
    ok(createMatchRequestSchema, createMatch)
    ok(createMatchRequestSchema, {
      ...createMatch,
      opponent: { kind: 'unknown' },
      result: { mode: 'games', games: ['W', 'L'], drawConfirmed: true },
    })
    ok(createMatchRequestSchema, { ...createMatch, result: { mode: 'match_only', outcome: 'D' } })
    ok(editMatchRequestSchema, editMatch)
    ok(matchSchema, match)
    ok(matchSchema, {
      ...match,
      opponent: { kind: 'known', archetype: { id: 'a2', displayName: 'Rakdos' } },
      mode: 'games',
      games: ['W', 'D', 'W'],
      outcome: 'W',
      note: 'gg',
    })
    // GET /matches/:id is a list item: `isOwn` is required (#173).
    ok(matchResponseSchema, { ...match, isOwn: false })
    expect(matchResponseSchema.safeParse(match).success).toBe(false)
  })

  it('summary, with and without decisive matches (the shape summarizeRecord returns, #29)', () => {
    ok(summaryResponseSchema, {
      ...{ wins: 6, losses: 3, draws: 1, total: 10, decisive: 9 },
      ...{ winRate: 2 / 3, ciLower: 0.3542, ciUpper: 0.8794 },
      excludedTeammateGames: 0,
    })
    ok(summaryResponseSchema, {
      ...{ wins: 0, losses: 0, draws: 4, total: 4, decisive: 0 },
      ...{ winRate: null, ciLower: null, ciUpper: null },
      excludedTeammateGames: 0,
    })
  })
})

describe('server-derived fields are not accepted from the client', () => {
  it.each(['playerId', 'teamId', 'format', 'loggedAt', 'membershipId'])(
    'match create rejects an extra %s key',
    (key) => {
      bad(createMatchRequestSchema, { ...createMatch, [key]: 'x' })
    },
  )

  it('match edit and deck create reject unknown keys too', () => {
    bad(editMatchRequestSchema, { ...editMatch, loggedAt: ts })
    bad(editMatchRequestSchema, { ...editMatch, deckId: 'd2' })
    bad(createDeckRequestSchema, { name: 'x', format: 'modern', archetypeId: 'a1', ownerId: 'm2' })
    const keyed = { name: 'x', format: 'modern', archetypeId: 'a1' }
    ok(createDeckRequestSchema, { ...keyed, idempotencyKey: crypto.randomUUID() })
    bad(createDeckRequestSchema, { ...keyed, idempotencyKey: 'not-a-uuid' })
    bad(editDeckRequestSchema, { name: 'x', archetypeId: 'a1', version: 1, ownerId: 'm2' })
  })
})

describe('decks and archetypes contracts (#120)', () => {
  const teamDeck = { ...deck, owner: { ...deck.owner, formerMember: false }, matchCount: 2 }

  it('valid examples parse', () => {
    ok(listDecksResponseSchema, { decks: [] })
    ok(listDecksResponseSchema, {
      decks: [
        teamDeck,
        { ...teamDeck, id: 'd2', archivedAt: ts, owner: { ...teamDeck.owner, formerMember: true } },
      ],
    })
    ok(archiveDeckRequestSchema, { archived: true, version: 3 })
    ok(patchDeckRequestSchema, { archived: false, version: 3 })
    ok(patchDeckRequestSchema, { name: 'Boros Burn v2', archetypeId: 'a1', version: 3 })
    ok(patchDeckRequestSchema, { name: 'x', format: 'pioneer', archetypeId: 'a1', version: 3 })
    ok(listArchetypesQuerySchema, { format: 'pioneer' })
    ok(listArchetypesResponseSchema, { archetypes: [archetype] })
    ok(createArchetypeResponseSchema, { archetype, created: false })
  })

  it('reject extra keys', () => {
    bad(listDecksResponseSchema, { decks: [teamDeck], total: 1 })
    bad(listDecksResponseSchema, {
      decks: [{ ...teamDeck, owner: { ...teamDeck.owner, email: 'x' } }],
    })
    bad(archiveDeckRequestSchema, { archived: true, version: 3, ownerId: 'm2' })
    bad(listArchetypesQuerySchema, { format: 'modern', teamId: 't2' })
    bad(listArchetypesResponseSchema, { archetypes: [{ ...archetype, teamId: 't1' }] })
    bad(createArchetypeResponseSchema, { archetype, created: true, conflict: false })
  })

  it('needs formerMember on listed owners and a version on every PATCH', () => {
    bad(listDecksResponseSchema, { decks: [deck] })
    bad(listDecksResponseSchema, { decks: [{ ...teamDeck, matchCount: undefined }] })
    bad(listDecksResponseSchema, { decks: [{ ...teamDeck, matchCount: -1 }] })
    bad(patchDeckRequestSchema, { name: 'x', format: 'vintage', archetypeId: 'a1', version: 3 })
    bad(patchDeckRequestSchema, { archived: true })
    bad(patchDeckRequestSchema, { name: 'x', archetypeId: 'a1' })
  })

  it('never mixes an edit and an archive change in one PATCH', () => {
    bad(patchDeckRequestSchema, { name: 'x', archetypeId: 'a1', archived: true, version: 3 })
    bad(patchDeckRequestSchema, { name: 'x', archived: true, version: 3 })
  })

  it('a deck with matches cannot be deleted: 409 in_use with a field error on id', () => {
    expect(ERROR_STATUS.in_use).toBe(409)
    ok(errorBodySchema, {
      error: {
        code: 'in_use',
        message: 'This deck has matches. Archive it instead.',
        requestId: 'r1',
        fieldErrors: { id: [{ code: DECK_HAS_MATCHES, message: 'Archive it instead.' }] },
      },
    })
  })

  it('requires typed created and formerMember flags', () => {
    bad(createArchetypeResponseSchema, { archetype })
    bad(listDecksResponseSchema, {
      decks: [{ ...teamDeck, owner: { ...teamDeck.owner, formerMember: 'no' } }],
    })
  })

  it('accepts only the three format keys', () => {
    for (const format of ['legacy', 'Modern', '', undefined]) {
      bad(listArchetypesQuerySchema, { format })
    }
  })
})

describe('match create request shape', () => {
  it('requires an explicit opponent choice', () => {
    const noOpponent: Record<string, unknown> = { ...createMatch }
    delete noOpponent.opponent
    bad(createMatchRequestSchema, noOpponent)
    bad(createMatchRequestSchema, { ...createMatch, opponent: {} })
    bad(createMatchRequestSchema, { ...createMatch, opponent: { kind: 'known' } })
    bad(createMatchRequestSchema, { ...createMatch, opponent: null })
  })

  it('rejects non-W/L/D games, games on a match-only result, and a missing outcome', () => {
    bad(createMatchRequestSchema, { ...createMatch, result: { mode: 'games', games: ['X'] } })
    bad(createMatchRequestSchema, {
      ...createMatch,
      result: { mode: 'match_only', outcome: 'W', games: ['W'] },
    })
    bad(createMatchRequestSchema, { ...createMatch, result: { mode: 'match_only' } })
  })

  it('leaves the result rules to the domain function (shape only here)', () => {
    // Both parse; validateMatchResult (#28) rejects them with games_required / games_after_match_decided.
    ok(createMatchRequestSchema, { ...createMatch, result: { mode: 'games', games: [] } })
    ok(createMatchRequestSchema, {
      ...createMatch,
      result: { mode: 'games', games: ['W', 'W', 'D'] },
    })
  })

  it('requires a UUID idempotency key and limits the note', () => {
    bad(createMatchRequestSchema, { ...createMatch, idempotencyKey: 'not-a-uuid' })
    bad(createMatchRequestSchema, { ...createMatch, note: 'x'.repeat(NOTE_MAX + 1) })
    ok(createMatchRequestSchema, { ...createMatch, note: 'x'.repeat(NOTE_MAX) })
  })
})

describe('names', () => {
  it('are trimmed, non-empty, and limited in length', () => {
    expect(
      createDeckRequestSchema.parse({ name: '  Boros Burn ', format: 'modern', archetypeId: 'a1' })
        .name,
    ).toBe('Boros Burn')
    bad(createDeckRequestSchema, { name: '   ', format: 'modern', archetypeId: 'a1' })
    bad(createDeckRequestSchema, {
      name: 'x'.repeat(DECK_NAME_MAX + 1),
      format: 'modern',
      archetypeId: 'a1',
    })
    bad(createArchetypeRequestSchema, { format: 'modern', displayName: '' })
  })
})

describe('bootstrap response', () => {
  it('rejects private or extra viewer fields such as email', () => {
    const valid = {
      viewer: { membershipId: 'm1', displayName: 'Sam', role: 'member' },
      team: { name: 'Test Team' },
      capabilities: {
        canInvite: false,
        canManageMembers: false,
        canManageArchetypes: false,
        canManageSeasons: false,
      },
      formats: [],
      decks: [],
      rememberedDeckId: null,
      archetypes: [],
      flags: { example: false, matchDetails: false, seasons: false },
    }
    ok(bootstrapResponseSchema, valid)
    bad(bootstrapResponseSchema, {
      ...valid,
      viewer: { ...valid.viewer, email: 'sam@example.test' },
    })
    bad(bootstrapResponseSchema, { ...valid, providerToken: 'x' })
    // The team is its name only: no id, members, or other teams.
    bad(bootstrapResponseSchema, { ...valid, team: { name: 'T', id: 't1' } })
    bad(bootstrapResponseSchema, { ...valid, team: { name: 'T', members: [] } })
    bad(bootstrapResponseSchema, { ...valid, team: undefined })
  })

  it('requires every declared flag as a boolean, and no undeclared ones', () => {
    const valid = {
      viewer: { membershipId: 'm1', displayName: 'Sam', role: 'member' },
      team: { name: 'Test Team' },
      capabilities: {
        canInvite: false,
        canManageMembers: false,
        canManageArchetypes: false,
        canManageSeasons: false,
      },
      formats: [],
      decks: [],
      rememberedDeckId: null,
      archetypes: [],
      flags: { example: false, matchDetails: false, seasons: false },
    }
    bad(bootstrapResponseSchema, { ...valid, flags: {} })
    bad(bootstrapResponseSchema, { ...valid, flags: undefined })
    bad(bootstrapResponseSchema, { ...valid, flags: { example: 'false' } })
    bad(bootstrapResponseSchema, { ...valid, flags: { example: false, unknown: true } })
  })
})

describe('notes', () => {
  it('treat a blank note as no note', () => {
    expect(createMatchRequestSchema.parse({ ...createMatch, note: '   ' }).note).toBeUndefined()
    expect(createMatchRequestSchema.parse({ ...createMatch, note: ' gg ' }).note).toBe('gg')
  })
})

describe('summary response', () => {
  it('accepts all-null or all-number rate and bounds, nothing in between', () => {
    const counts = { wins: 0, losses: 0, draws: 2, total: 2, decisive: 0, excludedTeammateGames: 0 }
    ok(summaryResponseSchema, { ...counts, winRate: null, ciLower: null, ciUpper: null })
    bad(summaryResponseSchema, { ...counts, winRate: 0.5, ciLower: null, ciUpper: null })
    bad(summaryResponseSchema, { ...counts, winRate: null, ciLower: 0.2, ciUpper: 0.8 })
    bad(summaryResponseSchema, { ...counts, winRate: 1.2, ciLower: 0.5, ciUpper: 1 })
  })
})

describe('formats and boundaries', () => {
  it('format keys and labels agree', () => {
    expect(Object.keys(FORMATS)).toEqual(formatSchema.options)
  })

  it('shared/contracts and shared/flags import only zod and other shared modules', () => {
    const shared = new URL('../../../../shared/', import.meta.url)
    const dir = new URL('contracts/', shared)
    const files = [
      ...readdirSync(dir)
        .filter((f) => f.endsWith('.ts'))
        .map((f) => new URL(f, dir)),
      new URL('flags.ts', shared),
    ]
    for (const file of files) {
      const source = readFileSync(file, 'utf8')
      for (const [, spec = ''] of source.matchAll(
        /(?:import|export)[^'"]*from\s+['"]([^'"]+)['"]/g,
      )) {
        const insideShared =
          spec.startsWith('.') && new URL(spec, file).href.startsWith(shared.href)
        expect(spec === 'zod' || insideShared, `${file.pathname} imports ${spec}`).toBe(true)
      }
    }
  })
})

describe('match details (#548)', () => {
  const matchOnly = { mode: 'match_only', outcome: 'W' }

  it.each([
    ['platform', ['paper', 'magic_online', 'magic_arena']],
    ['playContext', ['testing', 'league_or_ladder', 'tournament']],
    ['playDraw', ['play', 'draw']],
  ])('%s takes exactly its values, on create, edit, and the match', (field, values) => {
    for (const value of values) {
      for (const result of [createMatch.result, matchOnly]) {
        const create = { ...createMatch, result, [field]: value }
        expect(createMatchRequestSchema.parse(create)).toEqual(create)
        const edit = { ...editMatch, result, [field]: value }
        expect(editMatchRequestSchema.parse(edit)).toEqual(edit)
      }
      ok(matchSchema, { ...match, [field]: value })
    }
    for (const value of ['other', 'Paper', '', 1, [values[0]]]) {
      bad(createMatchRequestSchema, { ...createMatch, [field]: value })
      bad(editMatchRequestSchema, { ...editMatch, [field]: value })
      bad(matchSchema, { ...match, [field]: value })
    }
    bad(matchSchema, { ...match, [field]: undefined })
  })

  const cleared = { platform: null, playContext: null, playDraw: null }

  it('create reads null as omitted, with no default for either', () => {
    expect(createMatchRequestSchema.parse({ ...createMatch, ...cleared })).toEqual(createMatch)
    expect(createMatchRequestSchema.parse(createMatch)).toStrictEqual(createMatch)
  })

  it('edit keeps null (clear it) apart from omitted (keep what is stored)', () => {
    const edit = { ...editMatch, ...cleared }
    expect(editMatchRequestSchema.parse(edit)).toStrictEqual(edit)
    expect(editMatchRequestSchema.parse(editMatch)).toStrictEqual(editMatch)
  })
})

describe('teammate opponent (#418)', () => {
  const sam = { membershipId: 'm2', displayName: 'Sam' }

  it('is optional on create and edit, and must be a valid id', () => {
    ok(createMatchRequestSchema, createMatch)
    ok(createMatchRequestSchema, { ...createMatch, opponentMember: 'm2' })
    ok(editMatchRequestSchema, { ...editMatch, opponentMember: 'm2' })
    for (const opponentMember of ['', 'x'.repeat(65), null, 7, { membershipId: 'm2' }]) {
      bad(createMatchRequestSchema, { ...createMatch, opponentMember })
      bad(editMatchRequestSchema, { ...editMatch, opponentMember })
    }
  })

  it('still rejects unknown fields next to it', () => {
    bad(createMatchRequestSchema, { ...createMatch, opponentMember: 'm2', teammate: true })
  })

  it('appears on a match as a member reference or null', () => {
    ok(matchSchema, { ...match, opponentMember: null })
    ok(matchSchema, { ...match, opponentMember: sam })
    bad(matchSchema, { ...match, opponentMember: 'm2' })
    bad(matchSchema, { ...match, opponentMember: { ...sam, userId: 'u1' } })
    const { opponentMember, ...withoutOpponentMember } = match
    void opponentMember
    bad(matchSchema, withoutOpponentMember)
  })

  it('includeTeammateGames defaults to false and accepts only true or false', () => {
    expect(teammateGamesQuerySchema.parse({})).toEqual({ includeTeammateGames: false })
    expect(teammateGamesQuerySchema.parse({ includeTeammateGames: 'true' })).toEqual({
      includeTeammateGames: true,
    })
    expect(teammateGamesQuerySchema.parse({ includeTeammateGames: 'false' })).toEqual({
      includeTeammateGames: false,
    })
    for (const includeTeammateGames of ['yes', '1', '', 'TRUE', true]) {
      bad(teammateGamesQuerySchema, { includeTeammateGames })
    }
  })

  it('reports carry a non-negative excluded count, at the top level only', () => {
    const counts = { wins: 1, losses: 0, draws: 0, total: 1, decisive: 1 }
    const summary = { ...counts, winRate: 1, ciLower: 0.2, ciUpper: 1 }
    ok(summaryResponseSchema, { ...summary, excludedTeammateGames: 3 })
    // Only teammate games logged: zero decisive in the default team view, so null rates.
    const undecided = {
      ...counts,
      wins: 0,
      total: 0,
      decisive: 0,
      winRate: null,
      ciLower: null,
      ciUpper: null,
    }
    ok(summaryResponseSchema, { ...undecided, excludedTeammateGames: 4 })
    bad(summaryResponseSchema, { ...undecided, excludedTeammateGames: -1 })
    bad(summaryResponseSchema, { ...summary, excludedTeammateGames: -1 })
    bad(summaryResponseSchema, { ...summary, excludedTeammateGames: 1.5 })
    ok(matchupsResponseSchema, { groupBy: 'deck', rows: [], excludedTeammateGames: 0 })
    bad(matchupsResponseSchema, { groupBy: 'deck', rows: [], excludedTeammateGames: -1 })
    const player = { membershipId: 'm1', displayName: 'Ana', formerMember: false }
    ok(playersResponseSchema, { rows: [{ player, summary }], excludedTeammateGames: 2 })
    ok(playersResponseSchema, { rows: [{ player, summary: undecided }], excludedTeammateGames: 2 })
    bad(playersResponseSchema, {
      rows: [{ player, summary: { ...summary, excludedTeammateGames: 2 } }],
      excludedTeammateGames: 2,
    })
  })

  it('reports without the excluded count fail to parse (#436)', () => {
    const summary = {
      wins: 1,
      losses: 0,
      draws: 0,
      total: 1,
      decisive: 1,
      winRate: 1,
      ciLower: 0.2,
      ciUpper: 1,
    }
    const player = { membershipId: 'm1', displayName: 'Ana', formerMember: false }
    bad(summaryResponseSchema, summary)
    bad(summaryResponseSchema, { ...summary, excludedTeammateGames: null })
    bad(matchupsResponseSchema, { groupBy: 'deck', rows: [] })
    bad(playersResponseSchema, { rows: [{ player, summary }] })
  })
})

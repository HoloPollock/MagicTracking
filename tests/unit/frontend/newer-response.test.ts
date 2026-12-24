import { afterEach, describe, expect, it, vi } from 'vitest'
import type { z } from 'zod'
import { bootstrapResponseSchema } from '../../../shared/contracts/bootstrap'
import { matchListResponseSchema } from '../../../shared/contracts/matches'
import { playersResponseSchema, summaryResponseSchema } from '../../../shared/contracts/reports'
import { teamsResponseSchema } from '../../../shared/contracts/teams'
import { summarizeRecord } from '../../../shared/domain/record-summary'
import { FLAG_KEYS } from '../../../shared/flags'
import { apiRequest } from '../../../src/lib/api'

const flags = Object.fromEntries(FLAG_KEYS.map((key) => [key, true]))
const [first] = FLAG_KEYS
const without = (key: string) =>
  Object.fromEntries(Object.entries(flags).filter(([name]) => name !== key))
const team = { teamId: 't1', name: 'Test Team', role: 'member', displayName: 'Sam' }
const teams = { teams: [team], flags, removedFrom: { teamName: 'Old Team' } }
const match = {
  id: 'm1',
  reporter: { membershipId: 'p1', displayName: 'Sam' },
  deck: { id: 'd1', name: 'Rakdos' },
  format: 'pioneer',
  ownArchetype: { id: 'a1', displayName: 'Rakdos Midrange' },
  opponent: { kind: 'known', archetype: { id: 'a2', displayName: 'Izzet Phoenix' } },
  mode: 'games',
  games: ['W', 'W'],
  outcome: 'W',
  note: null,
  opponentMember: null,
  loggedAt: '2026-12-02T20:10:00.000Z',
  updatedAt: '2026-12-02T20:10:00.000Z',
  version: 1,
  isOwn: true,
}
const matches = { items: [match, match], nextCursor: null }
const record = (wins: number) => summarizeRecord({ wins, losses: 0, draws: 1 })
const players = (...summaries: object[]) => ({
  rows: summaries.map((summary) => ({
    player: { membershipId: 'p1', displayName: 'Sam', formerMember: false },
    summary,
  })),
  excludedTeammateGames: 0,
})
const summary = (wins: number) => ({
  ...record(wins),
  excludedTeammateGames: 0,
})
const boot = {
  viewer: { membershipId: 'p1', displayName: 'Sam', role: 'member' },
  team: { name: 'Test Team' },
  capabilities: { canInvite: false, canManageMembers: false, canManageArchetypes: false },
  formats: [],
  decks: [],
  rememberedDeckId: null,
  archetypes: [],
  flags,
}
const NEW = { added: { later: 1 } }

afterEach(() => vi.unstubAllGlobals())

function answer(schema: z.ZodType, body: unknown) {
  vi.stubGlobal('fetch', async () => Response.json(body))
  return apiRequest('/x', { schema })
}

describe('a response from a newer server', () => {
  it.each<[string, z.ZodType, unknown, unknown]>([
    ['at the top level', teamsResponseSchema, { ...teams, ...NEW }, teams],
    [
      'in a nested object',
      teamsResponseSchema,
      { ...teams, removedFrom: { teamName: 'Old Team', ...NEW } },
      teams,
    ],
    [
      'in a list item',
      matchListResponseSchema,
      { ...matches, items: [match, { ...match, ...NEW }] },
      matches,
    ],
    [
      'inside a tagged union',
      matchListResponseSchema,
      { ...matches, items: [match, { ...match, opponent: { ...match.opponent, ...NEW } }] },
      matches,
    ],
    ['in a union with a rate', summaryResponseSchema, { ...summary(2), ...NEW }, summary(2)],
    ['in a union without one', summaryResponseSchema, { ...summary(0), ...NEW }, summary(0)],
    [
      'in a union inside a list',
      playersResponseSchema,
      players({ ...record(0), ...NEW }, { ...record(2), ...NEW }),
      players(record(0), record(2)),
    ],
    ['as a new flag', teamsResponseSchema, { ...teams, flags: { ...flags, added: true } }, teams],
    [
      'in several places at once',
      matchListResponseSchema,
      {
        items: [{ ...match, ...NEW, deck: { ...match.deck, ...NEW } }, match],
        nextCursor: null,
        x: 1,
      },
      matches,
    ],
  ])('drops an unknown field %s', async (_, schema, body, expected) => {
    expect(schema.safeParse(body).success).toBe(false)
    expect(await answer(schema, body)).toEqual(expected)
  })

  it.each(FLAG_KEYS)('reads %s as off once the server stops sending it', async (key) => {
    const body = { ...teams, ...NEW, flags: { ...without(key), added: true } }
    expect(await answer(teamsResponseSchema, body)).toEqual({
      ...teams,
      flags: { ...flags, [key]: false },
    })
  })

  it('reads every flag as off when the server sends none', async () => {
    expect(await answer(teamsResponseSchema, { ...teams, flags: {} })).toEqual({
      ...teams,
      flags: Object.fromEntries(FLAG_KEYS.map((key) => [key, false])),
    })
  })

  it('reads a missing flag in the bootstrap as off', async () => {
    expect(await answer(bootstrapResponseSchema, { ...boot, flags: without(first!) })).toEqual({
      ...boot,
      flags: { ...flags, [first!]: false },
    })
  })

  it.each<[string, z.ZodType, unknown]>([
    ['a missing field', teamsResponseSchema, { ...teams, ...NEW, teams: undefined }],
    [
      'a missing true/false field that is not a flag',
      matchListResponseSchema,
      { ...matches, items: [{ ...match, isOwn: undefined }] },
    ],
    [
      'a missing capability',
      bootstrapResponseSchema,
      { ...boot, capabilities: { canInvite: true, canManageMembers: true } },
    ],
    ['no flags at all', teamsResponseSchema, { ...teams, flags: undefined }],
    [
      'a flag of the wrong type',
      teamsResponseSchema,
      { ...teams, flags: { ...flags, [first!]: 'on' } },
    ],
    ['a null flag', teamsResponseSchema, { ...teams, flags: { ...flags, [first!]: null } }],
    [
      'a wrong type',
      matchListResponseSchema,
      { ...matches, items: [{ ...match, ...NEW, version: '1' }] },
    ],
    [
      'an unknown enum value',
      matchListResponseSchema,
      { ...matches, items: [{ ...match, outcome: 'X' }] },
    ],
    [
      'an unknown union tag',
      matchListResponseSchema,
      { ...matches, items: [{ ...match, opponent: { kind: 'hidden' } }] },
    ],
    ['a union no option fits', summaryResponseSchema, { ...summary(2), ...NEW, wins: -1 }],
    ['no body', teamsResponseSchema, null],
  ])('still refuses %s', async (_, schema, body) => {
    await expect(answer(schema, body)).rejects.toMatchObject({ code: 'bad_response' })
  })
})

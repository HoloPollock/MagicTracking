import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ARCHETYPES, DECKS, PLAYERS, TEAM } from '../../../db/seed/data'
import expected from '../../../db/seed/expected-results.json'
import { seed } from '../../../db/seed/seed'
import {
  matchupsResponseSchema,
  playersQuerySchema,
  playersResponseSchema,
  reportFiltersSchema,
  summaryResponseSchema,
} from '../../../shared/contracts/reports'
import { user } from '../../../server/db/schema/auth'
import { archetype, deck } from '../../../server/db/schema/catalog'
import { match } from '../../../server/db/schema/matches'
import { membership, team } from '../../../server/db/schema/team'
import type { ResolvedMembership } from '../../../server/policies/membership'
import { readMatchups, readPlayers, readSummary } from '../../../server/services/reports'
import { AppError } from '../../../server/utils/errors'
import { databaseUrl } from '../db/test-database'

// The #102 seed, whose per-player and team totals are committed in expected-results.json.
const pool = new pg.Pool({ connectionString: databaseUrl, max: 3 })
const db = drizzle(pool)
const otherTeam = randomUUID()
const otherArchetype = randomUUID()
const otherMember = randomUUID()
const otherDeck = randomUUID()

const player = (key: string) => {
  const p = PLAYERS.find((x) => x.key === key)
  if (!p) throw new Error(key)
  return p
}
const viewerOf = (key: string): ResolvedMembership => ({
  membershipId: player(key).membershipId,
  teamId: TEAM.id,
  role: player(key).role,
  displayName: player(key).displayName,
})
const arch = (key: string) => ARCHETYPES.find((x) => x.key === key)?.id ?? ''
const deckId = (key: string) => DECKS.find((x) => x.key === key)?.id ?? ''
const summary = (key: string, filters: Record<string, string> = {}) =>
  readSummary(db, viewerOf(key), reportFiltersSchema.parse(filters))
const counts = async (key: string, filters: Record<string, string>) => {
  const { wins, losses, draws, total } = await summary(key, filters)
  return { wins, losses, draws, total }
}
// The seed has no teammate matches, so the teammate rule leaves nothing out of it.
const team0 = { ...expected.team, excludedTeammateGames: 0 }
const code = (p: Promise<unknown>) =>
  p.then(
    () => 'resolved',
    (e: unknown) => (e instanceof AppError ? e.code : String(e)),
  )

beforeAll(async () => {
  await seed(db)
  await db.insert(team).values({ id: otherTeam, name: 'Reports other team' })
  await db.insert(archetype).values({
    id: otherArchetype,
    teamId: otherTeam,
    format: 'modern',
    displayName: 'Burn',
    normalizedName: 'burn',
    canonicalId: otherArchetype,
  })
  await db.insert(user).values({
    id: `rep-${otherMember}`,
    name: 'Player',
    email: `google-rep-${otherMember}@users.invalid`,
  })
  await db.insert(membership).values({
    id: otherMember,
    teamId: otherTeam,
    userId: `rep-${otherMember}`,
    displayName: 'Other',
  })
  await db.insert(deck).values({
    id: otherDeck,
    teamId: otherTeam,
    ownerMembershipId: otherMember,
    name: 'Other Burn',
    format: 'modern',
    archetypeId: otherArchetype,
  })
  // Three wins in another team: no report of the seed team may ever count them (#153 QA).
  await db.insert(match).values(
    Array.from({ length: 3 }, () => ({
      teamId: otherTeam,
      reporterMembershipId: otherMember,
      deckId: otherDeck,
      format: 'modern',
      ownArchetypeId: otherArchetype,
      opponentStatus: 'unknown',
      entryMode: 'match_only',
      outcome: 'W',
    })),
  )
})

afterAll(async () => {
  await db.execute(sql`DELETE FROM match WHERE team_id = ${otherTeam}`)
  await db.execute(sql`DELETE FROM deck WHERE team_id = ${otherTeam}`)
  await db.execute(sql`DELETE FROM archetype WHERE team_id = ${otherTeam}`)
  await db.execute(sql`DELETE FROM membership WHERE team_id = ${otherTeam}`)
  await db.execute(sql`DELETE FROM "user" WHERE id = ${`rep-${otherMember}`}`)
  await db.execute(sql`DELETE FROM team WHERE id = ${otherTeam}`)
  await pool.end()
})

describe('readSummary on the seed', () => {
  it.each(PLAYERS.map((p) => [p.displayName, p.key]))(
    '%s, own view, matches the expected-results fixture',
    async (name, key) => {
      const own = summaryResponseSchema.parse(await summary(key))
      expect(own).toEqual({
        ...expected.players[name as keyof typeof expected.players],
        excludedTeammateGames: 0,
      })
    },
  )

  it('team view matches the fixture; a former member’s player filter still counts', async () => {
    expect(await summary('A', { view: 'team' })).toEqual(team0)
    expect(await summary('A', { view: 'team', player: player('E').membershipId })).toEqual({
      ...expected.players['Test Player E'],
      excludedTeammateGames: 0,
    })
  })

  it('never counts another team’s matches, with or without other filters', async () => {
    // The other team has three modern Unknown-opponent wins; the seed team's totals are unchanged.
    expect(await summary('A', { view: 'team' })).toEqual(team0)
    expect(await counts('A', { view: 'team', format: 'modern' })).toEqual({
      wins: 6,
      losses: 1,
      draws: 0,
      total: 7,
    })
    expect(await counts('A', { view: 'team', opponentArchetype: 'unknown' })).toEqual({
      wins: 1,
      losses: 1,
      draws: 1,
      total: 3,
    })
  })

  it('counts each match once, however many games it had', async () => {
    // Four matches on this deck: W–W, L–W–L, W–D–L–D–W, and W (11 games in all).
    expect(await counts('A', { deck: deckId('a-burn') })).toEqual({
      wins: 3,
      losses: 1,
      draws: 0,
      total: 4,
    })
  })

  it('keeps draws out of the rate, and has no estimate without decisive matches', async () => {
    expect(await summary('B')).toMatchObject({ draws: 1, decisive: 3, winRate: 1 / 3 })
    expect(await summary('C')).toMatchObject({
      total: 2,
      decisive: 0,
      winRate: null,
      ciLower: null,
      ciUpper: null,
    })
  })

  it('groups a merged archetype under its canonical entry, by either id', async () => {
    // Burn: A's Boros Burn (3–1) plus D's deck on the merged alias Mono Red Burn (2–0).
    const burn = { wins: 5, losses: 1, draws: 0, total: 6 }
    expect(await counts('A', { view: 'team', ownArchetype: arch('burn') })).toEqual(burn)
    expect(await counts('A', { view: 'team', ownArchetype: arch('mono-red') })).toEqual(burn)
  })

  it('filters by opponent, with Unknown as its own bucket, and by format', async () => {
    expect(await counts('A', { view: 'team', opponentArchetype: arch('murktide') })).toEqual({
      wins: 1,
      losses: 1,
      draws: 0,
      total: 2,
    })
    expect(await counts('A', { view: 'team', opponentArchetype: 'unknown' })).toEqual({
      wins: 1,
      losses: 1,
      draws: 1,
      total: 3,
    })
    expect(await counts('A', { view: 'team', format: 'pioneer' })).toEqual({
      wins: 1,
      losses: 2,
      draws: 1,
      total: 4,
    })
  })

  it('still counts an archived deck', async () => {
    expect(await counts('A', { deck: deckId('a-murktide') })).toEqual({
      wins: 1,
      losses: 0,
      draws: 0,
      total: 1,
    })
  })

  it('own view never includes a teammate, even with a teammate’s deck filter', async () => {
    expect(await counts('A', { deck: deckId('b-rakdos') })).toEqual({
      wins: 0,
      losses: 0,
      draws: 0,
      total: 0,
    })
  })

  it.each([
    ['another team’s archetype', { view: 'team', ownArchetype: otherArchetype }],
    ['another team’s opponent archetype', { opponentArchetype: otherArchetype }],
    ['another team’s deck', { deck: otherDeck }],
    ['another team’s player', { view: 'team', player: otherMember }],
    ['an unknown deck', { deck: randomUUID() }],
    ['a non-UUID player', { view: 'team', player: 'player-a' }],
  ])('%s → 404', async (_, filters) => {
    expect(await code(summary('A', filters as Record<string, string>))).toBe('not_found')
  })

  it('a missing deck filter uses the fixed not-found text (#288)', async () => {
    const err = await summary('A', { deck: randomUUID() }).catch((e: unknown) => e)
    expect(err).toMatchObject({
      code: 'not_found',
      message: 'We can’t find that deck. It may have been deleted.',
    })
  })

  it('a player filter needs the team view', () => {
    expect(reportFiltersSchema.safeParse({ player: player('B').membershipId }).success).toBe(false)
  })
})

const rowsOf = async (groupBy: 'deck' | 'ownArchetype' | 'opponentArchetype', filters = {}) =>
  matchupsResponseSchema
    .parse(
      await readMatchups(
        db,
        viewerOf('A'),
        reportFiltersSchema.parse({ view: 'team', ...filters }),
        groupBy,
      ),
    )
    .rows.map((r) => [
      r.group.kind === 'deck'
        ? r.group.name
        : r.group.kind === 'archetype'
          ? r.group.displayName
          : 'Unknown',
      `${r.wins}-${r.losses}-${r.draws}`,
      r.winRate,
    ])

describe('readMatchups on the seed (team view)', () => {
  it('by deck: archived and former members’ decks included, most matches first', async () => {
    expect(await rowsOf('deck')).toEqual([
      ['Boros Burn (seed)', '3-1-0', 0.75],
      ['Pioneer Rakdos (seed)', '1-2-1', 1 / 3],
      ['Domain Ramp (seed)', '0-0-2', null],
      ['Esper (seed)', '0-1-1', 0],
      ['Mono Red (seed)', '2-0-0', 1],
      ['Old Murktide (seed)', '1-0-0', 1],
    ])
  })

  it('names the format on deck and archetype rows', async () => {
    const { rows } = await readMatchups(
      db,
      viewerOf('A'),
      reportFiltersSchema.parse({ view: 'team' }),
      'ownArchetype',
    )
    expect(rows.map((r) => (r.group.kind === 'archetype' ? r.group.format : 'unknown'))).toEqual([
      'modern',
      'pioneer',
      'standard',
      'standard',
      'modern',
    ])
  })

  it('by own archetype: the merged alias groups under its canonical entry', async () => {
    expect(await rowsOf('ownArchetype')).toEqual([
      ['Burn', '5-1-0', 5 / 6],
      ['Rakdos Midrange', '1-2-1', 1 / 3],
      ['Domain Ramp', '0-0-2', null],
      ['Esper Midrange', '0-1-1', 0],
      ['Murktide', '1-0-0', 1],
    ])
  })

  it('by opponent: Unknown is its own row', async () => {
    expect(await rowsOf('opponentArchetype')).toEqual([
      ['Mono Green', '1-1-1', 0.5],
      ['Unknown', '1-1-1', 0.5],
      ['Burn', '2-0-0', 1],
      ['Domain Ramp', '0-1-1', 0],
      ['Murktide', '1-1-0', 0.5],
      ['Rakdos Midrange', '2-0-0', 1],
      ['Esper Midrange', '0-0-1', null],
    ])
  })

  it('applies the shared filters', async () => {
    expect(await rowsOf('deck', { format: 'pioneer' })).toEqual([
      ['Pioneer Rakdos (seed)', '1-2-1', 1 / 3],
    ])
  })
})

describe('readPlayers on the seed', () => {
  it('one row per player with the fixture summary; the removed member is flagged', async () => {
    const { rows } = playersResponseSchema.parse(
      await readPlayers(db, viewerOf('C'), playersQuerySchema.parse({})),
    )
    expect(rows.map((r) => r.player.displayName)).toEqual([
      'Test Player A',
      'Test Player B',
      'Test Player C',
      'Test Player D',
      'Test Player E',
    ])
    for (const r of rows) {
      expect(r.summary).toEqual(
        expected.players[r.player.displayName as keyof typeof expected.players],
      )
      expect(r.player.formerMember).toBe(r.player.displayName === 'Test Player E')
    }
  })

  it('takes the shared filters, and checks their ids in the team', async () => {
    const { rows } = await readPlayers(
      db,
      viewerOf('A'),
      reportFiltersSchema.parse({ format: 'pioneer' }),
    )
    expect(rows.map((r) => r.player.displayName)).toEqual(['Test Player B'])
    // A player filter works without view=team: players is always the team view.
    const one = await readPlayers(
      db,
      viewerOf('A'),
      playersQuerySchema.parse({ player: player('E').membershipId, view: 'my' }),
    )
    expect(one.rows).toEqual([
      {
        player: {
          membershipId: player('E').membershipId,
          displayName: 'Test Player E',
          formerMember: true,
        },
        summary: expected.players['Test Player E'],
      },
    ])
    expect(
      await code(readPlayers(db, viewerOf('A'), playersQuerySchema.parse({ deck: otherDeck }))),
    ).toBe('not_found')
  })
})

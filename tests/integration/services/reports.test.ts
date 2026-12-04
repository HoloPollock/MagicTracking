import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'
import { ARCHETYPES, DECKS, PLAYERS, TEAM } from '../../../db/seed/data'
import expected from '../../../db/seed/expected-results.json'
import { seed } from '../../../db/seed/seed'
import { reportFiltersSchema, summaryResponseSchema } from '../../../shared/contracts/reports'
import { user } from '../../../server/db/schema/auth'
import { archetype, deck } from '../../../server/db/schema/catalog'
import { match } from '../../../server/db/schema/matches'
import { membership, team } from '../../../server/db/schema/team'
import type { ResolvedMembership } from '../../../server/policies/membership'
import { readSummary } from '../../../server/services/reports'
import { AppError } from '../../../server/utils/errors'

// The #102 seed, whose per-player and team totals are committed in expected-results.json.
const pool = new pg.Pool({ connectionString: inject('databaseUrl'), max: 3 })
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
      expect(own).toEqual(expected.players[name as keyof typeof expected.players])
    },
  )

  it('team view matches the fixture; a former member’s player filter still counts', async () => {
    expect(await summary('A', { view: 'team' })).toEqual(expected.team)
    expect(await summary('A', { view: 'team', player: player('E').membershipId })).toEqual(
      expected.players['Test Player E'],
    )
  })

  it('never counts another team’s matches, with or without other filters', async () => {
    // The other team has three modern Unknown-opponent wins; the seed team's totals are unchanged.
    expect(await summary('A', { view: 'team' })).toEqual(expected.team)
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

  it('a player filter needs the team view', () => {
    expect(reportFiltersSchema.safeParse({ player: player('B').membershipId }).success).toBe(false)
  })
})

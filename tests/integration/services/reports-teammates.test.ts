import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  type MatchupGroup,
  matchupsResponseSchema,
  playersQuerySchema,
  playersResponseSchema,
  reportFiltersSchema,
  summaryResponseSchema,
} from '../../../shared/contracts/reports'
import { summarizeRecord } from '../../../shared/domain/record-summary'
import { user } from '../../../server/db/schema/auth'
import { archetype, deck } from '../../../server/db/schema/catalog'
import { match } from '../../../server/db/schema/matches'
import { membership, team } from '../../../server/db/schema/team'
import type { ResolvedMembership } from '../../../server/policies/membership'
import { readMatchups, readPlayers, readSummary } from '../../../server/services/reports'
import { databaseUrl } from '../db/test-database'

// Team reports leave out matches against a teammate unless asked (#411, #420). Own team, so the
// seed totals other files assert on never see these rows.
const pool = new pg.Pool({ connectionString: databaseUrl, max: 3 })
const db = drizzle(pool)
const teamId = randomUUID()
const [x, y] = [randomUUID(), randomUUID()]
const [burn, murk, rakdos] = [randomUUID(), randomUUID(), randomUUID()]
const [dx, dy, dyPioneer] = [randomUUID(), randomUUID(), randomUUID()]

const viewer = (membershipId: string): ResolvedMembership => ({
  membershipId,
  teamId,
  role: 'member',
  displayName: membershipId === x ? 'Teammate X' : 'Teammate Y',
})
const summary = (who: string, filters: Record<string, string>, include = false) =>
  readSummary(db, viewer(who), reportFiltersSchema.parse(filters), include).then((r) =>
    summaryResponseSchema.parse(r),
  )
const record = (wins: number, losses: number, draws: number, excludedTeammateGames: number) => ({
  ...summarizeRecord({ wins, losses, draws }),
  excludedTeammateGames,
})

beforeAll(async () => {
  await db.insert(team).values({ id: teamId, name: 'Teammate reports' })
  await db
    .insert(user)
    .values(
      [x, y].map((id) => ({ id: `tm-${id}`, name: 'Player', email: `tm-${id}@users.invalid` })),
    )
  await db.insert(membership).values([
    { id: x, teamId, userId: `tm-${x}`, displayName: 'Teammate X' },
    { id: y, teamId, userId: `tm-${y}`, displayName: 'Teammate Y' },
  ])
  const arch = (id: string, format: string, displayName: string) => ({
    id,
    teamId,
    format,
    displayName,
    normalizedName: displayName.toLowerCase(),
    canonicalId: id,
  })
  await db
    .insert(archetype)
    .values([
      arch(burn, 'modern', 'Burn'),
      arch(murk, 'modern', 'Murktide'),
      arch(rakdos, 'pioneer', 'Rakdos'),
    ])
  await db.insert(deck).values([
    { id: dx, teamId, ownerMembershipId: x, name: 'X Burn', format: 'modern', archetypeId: burn },
    { id: dy, teamId, ownerMembershipId: y, name: 'Y Murk', format: 'modern', archetypeId: murk },
    {
      id: dyPioneer,
      teamId,
      ownerMembershipId: y,
      name: 'Y Rakdos',
      format: 'pioneer',
      archetypeId: rakdos,
    },
  ])
  const row = (
    reporter: string,
    deckId: string,
    own: string,
    outcome: 'W' | 'L' | 'D',
    opponent: string | null,
    opponentMember: string | null = null,
    format = 'modern',
  ) => ({
    teamId,
    reporterMembershipId: reporter,
    deckId,
    format,
    ownArchetypeId: own,
    opponentStatus: opponent ? 'known' : 'unknown',
    opponentArchetypeId: opponent,
    opponentMembershipId: opponentMember,
    entryMode: 'match_only',
    outcome,
  })
  await db.insert(match).values([
    // One game between X and Y, logged from both sides.
    row(x, dx, burn, 'W', murk, y),
    row(y, dy, murk, 'L', burn, x),
    // Everything else is against someone outside the team.
    row(x, dx, burn, 'W', murk),
    row(x, dx, burn, 'L', null),
    row(y, dy, murk, 'D', burn),
    row(y, dyPioneer, rakdos, 'W', rakdos, null, 'pioneer'),
  ])
})

afterAll(async () => {
  await db.execute(sql`DELETE FROM match WHERE team_id = ${teamId}`)
  await db.execute(sql`DELETE FROM deck WHERE team_id = ${teamId}`)
  await db.execute(sql`DELETE FROM archetype WHERE team_id = ${teamId}`)
  await db.execute(sql`DELETE FROM membership WHERE team_id = ${teamId}`)
  await db.execute(sql`DELETE FROM "user" WHERE id IN (${`tm-${x}`}, ${`tm-${y}`})`)
  await db.execute(sql`DELETE FROM team WHERE id = ${teamId}`)
  await pool.end()
})

describe('team summary and the teammate rule', () => {
  it('leaves out both sides of a teammate game by default and says so', async () => {
    expect(await summary(x, { view: 'team' })).toEqual(record(2, 1, 1, 2))
  })

  it('includeTeammateGames=true restores the full totals and reports 0 excluded', async () => {
    expect(await summary(x, { view: 'team' }, true)).toEqual(record(3, 2, 1, 0))
  })

  it('My view counts every own match and always reports 0, whatever the switch', async () => {
    expect(await summary(x, {})).toEqual(record(2, 1, 0, 0))
    expect(await summary(x, {}, true)).toEqual(record(2, 1, 0, 0))
    expect(await summary(y, { view: 'my' })).toEqual(record(1, 1, 1, 0))
  })

  it('combines with the player, format, and archetype filters', async () => {
    expect(await summary(x, { view: 'team', player: y })).toEqual(record(1, 0, 1, 1))
    expect(await summary(x, { view: 'team', player: y }, true)).toEqual(record(1, 1, 1, 0))
    expect(await summary(x, { view: 'team', format: 'modern' })).toEqual(record(1, 1, 1, 2))
    expect(await summary(x, { view: 'team', format: 'pioneer' })).toEqual(record(1, 0, 0, 0))
    expect(await summary(x, { view: 'team', opponentArchetype: murk })).toEqual(record(1, 0, 0, 1))
    expect(await summary(x, { view: 'team', ownArchetype: burn })).toEqual(record(1, 1, 0, 1))
    expect(await summary(x, { view: 'team', deck: dy }, true)).toEqual(record(0, 1, 1, 0))
  })

  it('with every decisive match excluded, the rate and interval are null, never 0%', async () => {
    const left = await summary(x, { view: 'team', ownArchetype: murk })
    expect(left).toMatchObject({ total: 1, decisive: 0, excludedTeammateGames: 1 })
    expect(left).toMatchObject({ winRate: null, ciLower: null, ciUpper: null })
    expect(await summary(x, { view: 'team', ownArchetype: murk }, true)).toMatchObject({
      winRate: 0,
      excludedTeammateGames: 0,
    })
  })
})

describe('matchups and players with the teammate rule', () => {
  const matchups = async (
    filters: Record<string, string>,
    include = false,
    groupBy: MatchupGroup = 'opponentArchetype',
  ) => {
    const r = matchupsResponseSchema.parse(
      await readMatchups(db, viewer(x), reportFiltersSchema.parse(filters), groupBy, include),
    )
    return {
      excluded: r.excludedTeammateGames,
      rows: r.rows.map((g) => [
        g.group.kind === 'archetype'
          ? g.group.displayName
          : g.group.kind === 'deck'
            ? g.group.name
            : g.group.kind,
        `${g.wins}-${g.losses}-${g.draws}`,
      ]),
    }
  }

  it('team matchups drop teammate games unless included; My matchups keep them', async () => {
    expect(await matchups({ view: 'team' })).toEqual({
      excluded: 2,
      rows: [
        ['Burn', '0-0-1'],
        ['Murktide', '1-0-0'],
        ['Rakdos', '1-0-0'],
        ['unknown', '0-1-0'],
      ],
    })
    expect(await matchups({ view: 'team' }, true)).toEqual({
      excluded: 0,
      rows: [
        ['Burn', '0-1-1'],
        ['Murktide', '2-0-0'],
        ['Rakdos', '1-0-0'],
        ['unknown', '0-1-0'],
      ],
    })
    expect(await matchups({ view: 'my' })).toEqual({
      excluded: 0,
      rows: [
        ['Murktide', '2-0-0'],
        ['unknown', '0-1-0'],
      ],
    })
  })

  it('the deck and own-archetype groupings apply the same rule', async () => {
    expect(await matchups({ view: 'team' }, false, 'deck')).toEqual({
      excluded: 2,
      rows: [
        ['X Burn', '1-1-0'],
        ['Y Murk', '0-0-1'],
        ['Y Rakdos', '1-0-0'],
      ],
    })
    expect(await matchups({ view: 'team' }, true, 'deck')).toEqual({
      excluded: 0,
      rows: [
        ['X Burn', '2-1-0'],
        ['Y Murk', '0-1-1'],
        ['Y Rakdos', '1-0-0'],
      ],
    })
    expect(await matchups({ view: 'team' }, false, 'ownArchetype')).toEqual({
      excluded: 2,
      rows: [
        ['Burn', '1-1-0'],
        ['Murktide', '0-0-1'],
        ['Rakdos', '1-0-0'],
      ],
    })
    expect(await matchups({ view: 'team' }, true, 'ownArchetype')).toEqual({
      excluded: 0,
      rows: [
        ['Burn', '2-1-0'],
        ['Murktide', '0-1-1'],
        ['Rakdos', '1-0-0'],
      ],
    })
  })

  it('players rows drop teammate games unless included, with the excluded count', async () => {
    const players = async (filters: Record<string, string>, include = false) => {
      const r = playersResponseSchema.parse(
        await readPlayers(db, viewer(x), playersQuerySchema.parse(filters), include),
      )
      return { excluded: r.excludedTeammateGames, rows: r.rows.map((p) => p.summary) }
    }
    expect(await players({})).toEqual({
      excluded: 2,
      rows: [
        summarizeRecord({ wins: 1, losses: 1, draws: 0 }),
        summarizeRecord({ wins: 1, losses: 0, draws: 1 }),
      ],
    })
    expect(await players({}, true)).toEqual({
      excluded: 0,
      rows: [
        summarizeRecord({ wins: 2, losses: 1, draws: 0 }),
        summarizeRecord({ wins: 1, losses: 1, draws: 1 }),
      ],
    })
    expect(await players({ format: 'pioneer' })).toEqual({
      excluded: 0,
      rows: [summarizeRecord({ wins: 1, losses: 0, draws: 0 })],
    })
  })
})

import { randomUUID } from 'node:crypto'
import { between, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { platformSchema, playContextSchema } from '../../../shared/contracts/common'
import { matchListPageSchema } from '../../../shared/contracts/matches'
import {
  playersQuerySchema,
  reportFiltersSchema,
  type ReportFilters,
} from '../../../shared/contracts/reports'
import { setFlag } from '../../../server/cli/set-flag'
import { seasonLastDay } from '../../../server/db/queries/season-last-day'
import { archetype, deck } from '../../../server/db/schema/catalog'
import { match } from '../../../server/db/schema/matches'
import { season } from '../../../server/db/schema/seasons'
import { membership, team } from '../../../server/db/schema/team'
import { listMatches } from '../../../server/services/match-list'
import { readMatchups, readPlayers, readSummary } from '../../../server/services/reports'
import {
  createSeason,
  deleteSeason,
  editSeason,
  setTimeZone,
} from '../../../server/services/seasons'
import { databaseUrl } from '../db/test-database'

const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 })
const db = drizzle(pool)
const id = () => randomUUID()
const teams = { a: id(), b: id() }
const [me, mate] = [id(), id()]
const decks = { modern: id(), standard: id() }
const archetypes = { modern: id(), standard: id() }
const viewer = {
  teamId: teams.a,
  membershipId: me,
  role: 'member' as const,
  displayName: 'Me',
}
type Format = keyof typeof decks

const log = (
  at: string,
  over: Partial<typeof match.$inferInsert> = {},
  format: Format = 'modern',
) =>
  db.insert(match).values({
    teamId: teams.a,
    reporterMembershipId: me,
    deckId: decks[format],
    format,
    ownArchetypeId: archetypes[format],
    opponentStatus: 'unknown',
    entryMode: 'match_only',
    outcome: 'W',
    loggedAt: new Date(at),
    ...over,
  })
const addSeason = async (startsOn: string, endsOn: string | null = null, teamId = teams.a) => {
  const [row] = await db
    .insert(season)
    .values({ teamId, format: 'modern', name: 'S', startsOn, endsOn })
    .returning({ id: season.id })
  return row!.id
}
const setZone = (timeZone: string) => db.update(team).set({ timeZone }).where(eq(team.id, teams.a))

const reports = {
  summary: (f: ReportFilters) => readSummary(db, viewer, f),
  matchups: (f: ReportFilters) => readMatchups(db, viewer, f, 'deck'),
  players: (f: ReportFilters) => readPlayers(db, viewer, playersQuerySchema.parse(f)),
  matches: (f: ReportFilters) => listMatches(db, viewer, f, matchListPageSchema.parse({})),
}
/** How many matches each report counts, in the team view; the four must agree. */
const total = async (filters: Partial<ReportFilters>) => {
  const f = reportFiltersSchema.parse({ view: 'team', ...filters })
  const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0)
  const counts = [
    (await reports.summary(f)).total,
    sum((await reports.matchups(f)).rows.map((r) => r.total)),
    sum((await reports.players(f)).rows.map((r) => r.summary.total)),
    (await reports.matches(f)).items.length,
  ]
  expect(new Set(counts).size, `reports disagree: ${counts.join(', ')}`).toBe(1)
  return counts[0]
}

beforeAll(async () => {
  await db.insert(team).values([
    { id: teams.a, name: 'Filter A' },
    { id: teams.b, name: 'Filter B', timeZone: 'UTC' },
  ])
  await db.insert(membership).values([
    { id: me, teamId: teams.a, displayName: 'Me', role: 'admin' },
    { id: mate, teamId: teams.a, displayName: 'Mate' },
  ])
  for (const format of ['modern', 'standard'] as const) {
    const archetypeId = archetypes[format]
    await db.insert(archetype).values({
      id: archetypeId,
      teamId: teams.a,
      format,
      displayName: 'Burn',
      normalizedName: 'burn',
      canonicalId: archetypeId,
    })
    await db.insert(deck).values({
      id: decks[format],
      teamId: teams.a,
      ownerMembershipId: me,
      name: format,
      format,
      archetypeId,
    })
  }
})
beforeEach(async () => {
  await db.delete(match)
  await db.delete(season)
  await setZone('America/Vancouver')
  await setFlag(db, 'seasons', true, { scope: 'team', id: teams.a })
})
afterAll(() => pool.end())

describe('season filter, the same on all four reports (#648)', () => {
  it('splits at local midnight; an open season is cut short by the next one', async () => {
    const winter = await addSeason('2027-01-04')
    const spring = await addSeason('2027-03-01', '2027-04-30')
    await log('2027-03-01T06:59:59Z') // 28 February, 23:59:59 in Vancouver
    expect([await total({ season: winter }), await total({ season: spring })]).toEqual([1, 0])
    await log('2027-03-01T07:00:00Z') // 1 March, 00:00:00
    expect([await total({ season: winter }), await total({ season: spring })]).toEqual([1, 1])
    await log('2027-05-01T06:59:59Z') // the last moment of Spring's last day
    expect(await total({ season: spring })).toBe(2)
  })

  it('leaves out matches in a gap and before the first season; no filter counts them all', async () => {
    const winter = await addSeason('2027-01-04')
    const spring = await addSeason('2027-03-01', '2027-04-30')
    const summer = await addSeason('2027-06-01')
    await log('2026-12-20T20:00:00Z')
    await log('2027-05-10T20:00:00Z')
    for (const s of [winter, spring, summer]) expect(await total({ season: s })).toBe(0)
    expect(await total({})).toBe(2)
    await log('2028-06-01T20:00:00Z') // Summer is still open
    expect(await total({ season: summer })).toBe(1)
  })

  it.each([
    ['25-hour day', '2026-11-01', '2026-11-01T04:00:00Z', '2026-11-02T05:00:00Z'],
    ['23-hour day', '2027-03-14', '2027-03-14T05:00:00Z', '2027-03-15T04:00:00Z'],
  ])('a New York clock change: the %s belongs wholly to its date', async (_, day, from, until) => {
    await setZone('America/New_York')
    const only = await addSeason(day, day)
    const before = (at: string) => new Date(Date.parse(at) - 1000).toISOString()
    await log(before(from))
    await log(until)
    expect(await total({ season: only })).toBe(0)
    await log(from)
    await log(before(until))
    expect(await total({ season: only })).toBe(2)
  })

  // A past date: Cuba dropped its 2027 change, so later ones depend on the server's timezone data.
  it('Havana, whose clocks skipped midnight on 8 March 2026: that day starts at 01:00', async () => {
    await setZone('America/Havana')
    const one = await addSeason('2026-03-01')
    const two = await addSeason('2026-03-08')
    await log('2026-03-08T04:59:59Z') // 7 March, 23:59:59 in Havana
    expect([await total({ season: one }), await total({ season: two })]).toEqual([1, 0])
    await log('2026-03-08T05:00:00Z') // 8 March, 01:00:00, one second later
    expect([await total({ season: one }), await total({ season: two })]).toEqual([1, 1])
  })

  it('Havana, whose clocks repeated midnight on 2 November 2025: that day starts at the first one', async () => {
    await setZone('America/Havana')
    const one = await addSeason('2025-10-01')
    const two = await addSeason('2025-11-02')
    await log('2025-11-02T03:59:59Z') // 1 November, 23:59:59 in Havana
    expect([await total({ season: one }), await total({ season: two })]).toEqual([1, 0])
    await log('2025-11-02T04:00:00Z') // 2 November, 00:00:00, the first of two
    expect([await total({ season: one }), await total({ season: two })]).toEqual([1, 1])
  })

  it('the match list pages through a season: every match in it once, and no other', async () => {
    const spring = await addSeason('2027-03-01', '2027-04-30')
    await log('2027-02-20T20:00:00Z')
    // Two at each time, so pages of three also split matches logged at the same moment.
    for (const day of ['02', '03', '04', '05']) {
      for (let i = 0; i < 2; i++) await log(`2027-03-${day}T20:00:00Z`)
    }
    await log('2027-05-10T20:00:00Z')
    const inSeason = await db
      .select({ id: match.id })
      .from(match)
      .where(between(match.loggedAt, new Date('2027-03-01'), new Date('2027-05-01')))
    const filters = reportFiltersSchema.parse({ view: 'team', season: spring })
    const pages: string[][] = []
    let cursor: string | null = null
    do {
      const page = matchListPageSchema.parse({ limit: 3, cursor: cursor ?? undefined })
      const res = await listMatches(db, viewer, filters, page)
      pages.push(res.items.map((m) => m.id))
      cursor = res.nextCursor
    } while (cursor)
    expect(pages.map((p) => p.length)).toEqual([3, 3, 2])
    expect(pages.flat().sort()).toEqual(inSeason.map((m) => m.id).sort())
  })

  it("combines with the other filters and views; another format's matches never count", async () => {
    const spring = await addSeason('2027-03-01')
    const at = '2027-03-10T20:00:00Z'
    await log(at)
    await log(at, { reporterMembershipId: mate, outcome: 'L' })
    await log(at, {}, 'standard')
    expect(await total({ season: spring })).toBe(2)
    expect(await total({ season: spring, player: mate })).toBe(1)
    expect(await total({ season: spring, format: 'modern', deck: decks.modern })).toBe(2)
    const burn = { ownArchetype: archetypes.modern, opponentArchetype: 'unknown' }
    expect(await total({ season: spring, ...burn })).toBe(2)
    expect(await total({ season: spring, format: 'standard' })).toBe(0)
    const my = reportFiltersSchema.parse({ view: 'my', season: spring })
    expect(await reports.summary(my)).toMatchObject({ wins: 1, losses: 0, total: 1 })
    expect((await reports.matches(my)).items).toHaveLength(1)
    expect((await reports.matchups(my)).rows).toMatchObject([{ total: 1 }])
  })

  it('a season with no decisive matches has no estimate', async () => {
    const spring = await addSeason('2027-03-01')
    await log('2027-03-10T20:00:00Z', { outcome: 'D' })
    expect(
      await reports.summary(reportFiltersSchema.parse({ view: 'team', season: spring })),
    ).toMatchObject({ draws: 1, decisive: 0, winRate: null, ciLower: null, ciUpper: null })
  })

  it("a season's last day ignores another team's seasons, even with no team filter", async () => {
    await addSeason('2027-03-01')
    await addSeason('2027-03-21')
    await addSeason('2027-03-11', null, teams.b)
    await addSeason('2027-03-31', null, teams.b)
    const rows = await db
      .select({ teamId: season.teamId, startsOn: season.startsOn, lastDay: seasonLastDay })
      .from(season)
      .orderBy(season.startsOn)
    expect(rows).toEqual([
      { teamId: teams.a, startsOn: '2027-03-01', lastDay: '2027-03-20' },
      { teamId: teams.b, startsOn: '2027-03-11', lastDay: '2027-03-30' },
      { teamId: teams.a, startsOn: '2027-03-21', lastDay: null },
      { teamId: teams.b, startsOn: '2027-03-31', lastDay: null },
    ])
  })

  it("another team's season is the same 404 as a missing or malformed one", async () => {
    const theirs = await addSeason('2027-03-01', null, teams.b)
    for (const read of Object.values(reports)) {
      for (const bad of [theirs, id(), 'abc']) {
        await expect(
          read(reportFiltersSchema.parse({ view: 'team', season: bad })),
        ).rejects.toMatchObject({ code: 'not_found', message: 'That season does not exist.' })
      }
    }
  })

  it('with the flag off, a request with a season is the unknown-route 404; others are unchanged', async () => {
    const spring = await addSeason('2027-03-01')
    await log('2027-03-10T20:00:00Z')
    await setFlag(db, 'seasons', false, { scope: 'team', id: teams.a })
    for (const read of Object.values(reports)) {
      await expect(
        // Even with another bad filter, whose own 404 would show that the season was read.
        read(reportFiltersSchema.parse({ view: 'team', season: spring, deck: id() })),
      ).rejects.toMatchObject({ status: 404, message: 'No such API route' })
    }
    expect(await total({})).toBe(1)
  })
})

describe('after an admin changes a season (SEASONS.md decision 4)', () => {
  it('every report regroups at once, and All seasons still counts every match', async () => {
    const admin = { ...viewer, role: 'admin' as const }
    const dates = { startsOn: '2027-03-01', endsOn: '2027-04-30' }
    const addSpring = () => createSeason(db, admin, { format: 'modern', name: 'Spring', ...dates })
    const winter = await addSeason('2027-01-04')
    const totals = async (spring?: { id: string }) => ({
      winter: await total({ season: winter }),
      ...(spring && { spring: await total({ season: spring.id }) }),
      all: await total({}),
    })

    await log('2026-12-20T20:00:00Z') // before Winter
    await log('2027-02-15T20:00:00Z')
    await log('2027-03-01T06:59:59Z') // 28 February, 23:59:59 in Vancouver; 1 March in New York
    await log('2027-03-01T07:00:00Z') // 1 March, 00:00:00 in Vancouver
    await log('2027-03-05T20:00:00Z')
    await log('2027-04-10T20:00:00Z')
    await log('2027-05-10T20:00:00Z') // after Spring
    expect(await totals()).toEqual({ winter: 6, all: 7 })

    const added = await addSpring()
    expect(await totals(added), 'added in the past').toEqual({ winter: 2, spring: 3, all: 7 })

    const later = { name: 'Spring', ...dates, startsOn: '2027-03-08' }
    const moved = await editSeason(db, admin, added.id, { ...later, version: added.version })
    expect(await totals(moved), 'starts later').toEqual({ winter: 4, spring: 1, all: 7 })

    const newName = { ...later, name: 'Spring RCQ', version: moved.version }
    const renamed = await editSeason(db, admin, added.id, newName)
    expect(await totals(renamed), 'renamed').toEqual({ winter: 4, spring: 1, all: 7 })

    const noLastDay = { ...newName, endsOn: null, version: renamed.version }
    const reopened = await editSeason(db, admin, added.id, noLastDay)
    expect(await totals(reopened), 'last day cleared').toEqual({ winter: 4, spring: 2, all: 7 })

    const back = { name: 'Spring RCQ', ...dates, version: reopened.version }
    const restored = await editSeason(db, admin, added.id, back)
    expect(await totals(restored), 'dates put back').toEqual({ winter: 2, spring: 3, all: 7 })

    await setTimeZone(db, admin, { timeZone: 'America/New_York' })
    expect(await totals(restored), 'timezone changed').toEqual({ winter: 1, spring: 4, all: 7 })
    await setTimeZone(db, admin, { timeZone: 'America/Vancouver' })

    await deleteSeason(db, admin, added.id, restored.version)
    expect(await totals(), 'deleted').toEqual({ winter: 6, all: 7 })

    expect(await totals(await addSpring()), 'added again').toEqual({ winter: 2, spring: 3, all: 7 })
  })
})

describe('platform and context filters, the same on all four reports (#638)', () => {
  const PLATFORM_VALUES = [...platformSchema.options, null]
  const CONTEXT_VALUES = [...playContextSchema.options, null]
  const at = '2027-03-10T20:00:00Z'

  beforeEach(async () => {
    await setFlag(db, 'matchDetails', true, { scope: 'team', id: teams.a })
    // One of my matches for each pair of values, "not recorded" included.
    for (const platform of PLATFORM_VALUES) {
      for (const playContext of CONTEXT_VALUES) await log(at, { platform, playContext })
    }
  })

  it('each value, and not_set, alone and together; no filter counts every match', async () => {
    const pairs = PLATFORM_VALUES.length * CONTEXT_VALUES.length
    expect(await total({})).toBe(pairs)
    for (const platform of [...platformSchema.options, 'not_set'] as const) {
      expect(await total({ platform }), platform).toBe(CONTEXT_VALUES.length)
      for (const context of [...playContextSchema.options, 'not_set'] as const) {
        expect(await total({ platform, context }), `${platform} ${context}`).toBe(1)
      }
    }
    for (const context of [...playContextSchema.options, 'not_set'] as const) {
      expect(await total({ context }), context).toBe(PLATFORM_VALUES.length)
    }
    // Lists the match with those exact values, not just one match.
    const f = reportFiltersSchema.parse({ view: 'team', platform: 'paper', context: 'not_set' })
    expect((await reports.matches(f)).items).toMatchObject([
      { platform: 'paper', playContext: null },
    ])
  })

  it('combines with every other filter, in both views', async () => {
    const both = { platform: 'paper', context: 'tournament' } as const
    const spring = await addSeason('2027-03-01')
    await log(at, { platform: 'paper', playContext: 'tournament', reporterMembershipId: mate })
    await log(at, { platform: 'paper', playContext: 'tournament' }, 'standard')
    await log('2027-02-10T20:00:00Z', { platform: 'paper', playContext: 'tournament' })
    expect(await total(both)).toBe(4)
    expect(await total({ ...both, player: mate })).toBe(1)
    expect(await total({ ...both, format: 'standard' })).toBe(1)
    expect(await total({ ...both, deck: decks.modern })).toBe(3)
    expect(await total({ ...both, ownArchetype: archetypes.standard })).toBe(1)
    expect(await total({ ...both, opponentArchetype: 'unknown' })).toBe(4)
    expect(await total({ ...both, opponentArchetype: archetypes.modern })).toBe(0)
    expect(await total({ ...both, season: spring })).toBe(2)
    const my = reportFiltersSchema.parse({ view: 'my', ...both })
    expect(await reports.summary(my)).toMatchObject({ total: 3 })
    expect((await reports.matchups(my)).rows.map((r) => r.total).sort()).toEqual([1, 2])
    expect((await reports.matches(my)).items).toHaveLength(3)
  })

  it('a teammate match counts only when its platform matches', async () => {
    await db.delete(match)
    await log(at, { platform: 'paper', opponentMembershipId: mate })
    for (const [platform, n] of [
      ['paper', 1],
      ['magic_arena', 0],
    ] as const) {
      const team = reportFiltersSchema.parse({ view: 'team', platform })
      const my = reportFiltersSchema.parse({ view: 'my', platform })
      const rows = Array(n).fill({ total: 1 })
      expect(await readSummary(db, viewer, team, true), platform).toMatchObject({ total: n })
      expect((await readMatchups(db, viewer, team, 'deck', true)).rows).toMatchObject(rows)
      expect(
        (await readPlayers(db, viewer, playersQuerySchema.parse(team), true)).rows,
      ).toMatchObject(rows.map((summary) => ({ summary })))
      expect((await reports.matches(team)).items).toHaveLength(n)
      expect(await reports.summary(my)).toMatchObject({ total: n })
      expect((await reports.matchups(my)).rows).toMatchObject(rows)
      expect((await reports.matches(my)).items).toHaveLength(n)
      expect(await reports.summary(team)).toMatchObject({ total: 0, excludedTeammateGames: n })
    }
  })

  it('a filter that leaves only draws, or nothing, has no estimate', async () => {
    await db.delete(match)
    await log(at, { platform: 'paper', outcome: 'D' })
    for (const [platform, draws] of [
      ['paper', 1],
      ['magic_arena', 0],
    ] as const) {
      expect(
        await reports.summary(reportFiltersSchema.parse({ view: 'team', platform })),
      ).toMatchObject({ draws, decisive: 0, winRate: null, ciLower: null, ciUpper: null })
    }
  })

  it("never counts another team's matches", async () => {
    const [member, theirDeck, theirArchetype] = [id(), id(), id()]
    await db.insert(membership).values({ id: member, teamId: teams.b, displayName: 'Theirs' })
    await db.insert(archetype).values({
      id: theirArchetype,
      teamId: teams.b,
      format: 'modern',
      displayName: 'Burn',
      normalizedName: 'burn',
      canonicalId: theirArchetype,
    })
    await db.insert(deck).values({
      id: theirDeck,
      teamId: teams.b,
      ownerMembershipId: member,
      name: 'Theirs',
      format: 'modern',
      archetypeId: theirArchetype,
    })
    const theirs = {
      teamId: teams.b,
      reporterMembershipId: member,
      deckId: theirDeck,
      ownArchetypeId: theirArchetype,
    }
    await log(at, { ...theirs, platform: 'paper', playContext: 'testing' })
    await log(at, theirs)
    expect(await total({ platform: 'paper', context: 'testing' })).toBe(1)
    expect(await total({ platform: 'not_set', context: 'not_set' })).toBe(1)
  })

  it('with the flag off, a request with either is the unknown-route 404; others are unchanged', async () => {
    await setFlag(db, 'matchDetails', false, { scope: 'team', id: teams.a })
    for (const read of Object.values(reports)) {
      for (const sent of [{ platform: 'paper' }, { context: 'not_set' }]) {
        await expect(
          // Even with another bad filter, whose own 404 would show that these were read.
          read(reportFiltersSchema.parse({ view: 'team', ...sent, deck: id() })),
        ).rejects.toMatchObject({ status: 404, message: 'No such API route' })
      }
    }
    expect(await total({})).toBe(PLATFORM_VALUES.length * CONTEXT_VALUES.length)
  })
})

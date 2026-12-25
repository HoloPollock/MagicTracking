import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  listSeasonsResponseSchema,
  SEASON_OVERLAP,
  seasonResponseSchema,
  TIME_ZONE_REQUIRED,
  TIME_ZONE_UNKNOWN,
  type CreateSeasonRequest,
  type EditSeasonRequest,
  type Season,
} from '../../../shared/contracts/seasons'
import { user } from '../../../server/db/schema/auth'
import { archetype, deck } from '../../../server/db/schema/catalog'
import { season } from '../../../server/db/schema/seasons'
import { membership, team } from '../../../server/db/schema/team'
import type { ResolvedMembership } from '../../../server/policies/membership'
import { createMatch } from '../../../server/services/matches'
import {
  createSeason,
  deleteSeason,
  editSeason,
  listSeasons,
  setTimeZone,
} from '../../../server/services/seasons'
import { AppError } from '../../../server/utils/errors'
import { databaseUrl } from '../db/test-database'

const pool = new pg.Pool({ connectionString: databaseUrl, max: 5 })
const db = drizzle(pool)
const id = () => randomUUID()
const teams = { a: id(), b: id() }
const m = { admin: id(), other: id() }
const burn = id()
const deckId = id()
const userId = `season-admin-${teams.a}`

const viewer = (teamId: string, membershipId: string, role: ResolvedMembership['role']) => ({
  teamId,
  membershipId,
  role,
  displayName: 'Viewer',
})
const admin = viewer(teams.a, m.admin, 'admin')
const otherAdmin = viewer(teams.b, m.other, 'admin')

const logMatch = () =>
  db.transaction(async (tx) => {
    // A match that has to wait for a season write fails instead of hanging.
    await tx.execute(sql`SET LOCAL lock_timeout = '3s'`)
    return createMatch(tx, { id: userId }, teams.a, {
      deckId,
      opponent: { kind: 'unknown' },
      result: { mode: 'games', games: ['W', 'W'] },
      idempotencyKey: id(),
    })
  })
/** Resolves once `n` queries in this file's database wait for a lock. */
const waiting = (n: number) =>
  expect
    .poll(async () => {
      const { rows } = await db.execute(sql`SELECT 1 FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`)
      return rows.length
    })
    .toBe(n)
const matchRows = async () =>
  (
    await db.execute(sql`SELECT m.*, g.ordinal, g.result FROM match m JOIN game g ON g.match_id = m.id
    WHERE m.team_id = ${teams.a} ORDER BY m.id, g.ordinal`)
  ).rows
const seasonRows = async (teamId = teams.a) =>
  (await db.execute(sql`SELECT * FROM season WHERE team_id = ${teamId} ORDER BY id`)).rows

const failure = (p: Promise<unknown>) =>
  p.then(
    () => 'resolved',
    (e: unknown) => {
      if (!(e instanceof AppError)) throw e
      const [field, errors] = Object.entries(e.fieldErrors ?? {})[0] ?? []
      return field ? `${field} ${errors?.[0]?.code}: ${e.message}` : e.code
    },
  )

const add = (over: Partial<CreateSeasonRequest> & { name: string; startsOn: string }) =>
  createSeason(db, admin, { format: 'modern', ...over })
/** The seasons of docs/seasons/SEASONS.md. */
const addExample = async () => ({
  summer: await add({ name: 'Summer', startsOn: '2027-06-01' }),
  winter: await add({ name: 'Winter', startsOn: '2027-01-04' }),
  spring: await add({ name: 'Spring', startsOn: '2027-03-01', endsOn: '2027-04-30' }),
})
const edit = (s: Season, over: Partial<EditSeasonRequest> = {}, on: NodePgDatabase = db) =>
  editSeason(on, admin, s.id, {
    name: s.name,
    startsOn: s.startsOn,
    endsOn: s.endsOn,
    version: s.version,
    ...over,
  })
/** `Name first–last` of each Modern season, as `GET /seasons` lists them. */
const runs = async () =>
  (await listSeasons(db, admin)).seasons
    .filter((s) => s.format === 'modern')
    .map((s) => `${s.name} ${s.startsOn}–${s.lastDay ?? 'open'}`)

beforeAll(async () => {
  await db.insert(user).values({ id: userId, name: 'P', email: `${userId}@users.invalid` })
  await db.insert(team).values([
    { id: teams.a, name: 'Seasons A' },
    { id: teams.b, name: 'Seasons B', timeZone: 'UTC' },
  ])
  await db.insert(membership).values([
    { id: m.admin, teamId: teams.a, userId, displayName: 'Admin', role: 'admin' },
    { id: m.other, teamId: teams.b, displayName: 'Other', role: 'admin' },
  ])
  await db.insert(archetype).values({
    id: burn,
    teamId: teams.a,
    format: 'modern',
    displayName: 'Burn',
    normalizedName: 'burn',
    canonicalId: burn,
  })
  await db.insert(deck).values({
    id: deckId,
    teamId: teams.a,
    ownerMembershipId: m.admin,
    name: 'Burn',
    format: 'modern',
    archetypeId: burn,
  })
  await logMatch()
})
beforeEach(async () => {
  await db.delete(season)
  await db.update(team).set({ timeZone: 'America/Vancouver' }).where(eq(team.id, teams.a))
})
afterAll(() => pool.end())

describe('reading seasons', () => {
  it('any member reads each format, latest first, with the worked-out last day (decision 2)', async () => {
    await addExample()
    await add({ format: 'standard', name: 'Std', startsOn: '2027-04-15' })
    const member = viewer(teams.a, id(), 'member')
    const list = listSeasonsResponseSchema.parse(await listSeasons(db, member))
    expect(list.timeZone).toBe('America/Vancouver')
    expect(list.seasons.map((s) => [s.format, s.name, s.endsOn, s.lastDay])).toEqual([
      ['modern', 'Summer', null, null],
      ['modern', 'Spring', '2027-04-30', '2027-04-30'],
      ['modern', 'Winter', null, '2027-02-28'],
      ['standard', 'Std', null, null],
    ])
    expect(await listSeasons(db, otherAdmin)).toEqual({ timeZone: 'UTC', seasons: [] })
  })

  it("status compares with today in the team's timezone, both ends included", async () => {
    const statusIn = async (timeZone: string, startsOn: string, endsOn: string | null) => {
      await db.delete(season)
      await setTimeZone(db, admin, { timeZone })
      return (await add({ name: 'S', startsOn, endsOn })).status
    }
    // These two zones are 25 hours apart, so their dates always differ.
    const { rows } = await db.execute<{ east: string; west: string }>(sql`SELECT
      (now() AT TIME ZONE 'Pacific/Kiritimati')::date::text AS east,
      (now() AT TIME ZONE 'Pacific/Pago_Pago')::date::text AS west`)
    const { east, west } = rows[0]!
    expect(await statusIn('Pacific/Kiritimati', east, east)).toBe('running')
    expect(await statusIn('Pacific/Pago_Pago', east, east)).toBe('upcoming')
    expect(await statusIn('Pacific/Pago_Pago', west, west)).toBe('running')
    expect(await statusIn('Pacific/Kiritimati', west, west)).toBe('ended')
    expect(await statusIn('Pacific/Kiritimati', west, null)).toBe('running')
  })

  it('an open season has ended once the next one starts', async () => {
    await add({ name: 'Old', startsOn: '2020-01-01' })
    await add({ name: 'New', startsOn: '2021-01-01' })
    const { seasons } = await listSeasons(db, admin)
    expect(seasons.map((s) => [s.name, s.status])).toEqual([
      ['New', 'running'],
      ['Old', 'ended'],
    ])
  })
})

describe('writing seasons', () => {
  it('refuses an overlap in the format only, naming the season to change (decision 1)', async () => {
    const { spring } = await addExample()
    const before = await seasonRows()
    const april = { name: 'April', startsOn: '2027-04-15' }
    expect(await failure(add(april))).toBe(
      `startsOn ${SEASON_OVERLAP}: These dates overlap Spring (2027-03-01 to 2027-04-30).`,
    )
    expect(await failure(add({ name: 'May', startsOn: '2027-05-01', endsOn: '2027-06-01' }))).toBe(
      `endsOn ${SEASON_OVERLAP}: These dates overlap Summer (from 2027-06-01).`,
    )
    expect(await failure(edit(spring, { endsOn: '2027-06-10' }))).toContain(
      `endsOn ${SEASON_OVERLAP}`,
    )
    expect(await seasonRows()).toEqual(before)

    expect((await add({ ...april, format: 'standard' })).format).toBe('standard')
    await edit(spring, { endsOn: '2027-04-14' })
    await add(april)
    expect(await runs()).toEqual([
      'Summer 2027-06-01–open',
      'April 2027-04-15–2027-05-31',
      'Spring 2027-03-01–2027-04-14',
      'Winter 2027-01-04–2027-02-28',
    ])
  })

  it("another team's season on the same dates is no overlap, and its name is never shown", async () => {
    const dates = { format: 'modern' as const, startsOn: '2027-03-01', endsOn: '2027-04-30' }
    await createSeason(db, otherAdmin, { ...dates, name: 'Theirs' })
    const ours = await add({ ...dates, name: 'Ours' })
    expect(await failure(edit(ours, { startsOn: '2027-03-02' }))).toBe('resolved')
    expect(await seasonRows()).toMatchObject([{ name: 'Ours', version: 1 }])
    expect(await seasonRows(teams.b)).toMatchObject([{ name: 'Theirs', version: 0 }])
  })

  it('regroups by dates alone: no other season row and no match changes (decisions 2 and 4)', async () => {
    const matches = await matchRows()
    expect(matches).toHaveLength(2)
    const { winter, spring, summer } = await addExample()
    const others = async () =>
      (await seasonRows()).filter((r) => r.id === winter.id || r.id === summer.id)
    const before = await others()

    const moved = seasonResponseSchema.parse(await edit(spring, { startsOn: '2027-03-08' }))
    expect(moved).toMatchObject({ id: spring.id, version: 1, lastDay: '2027-04-30' })
    expect(await runs()).toContain('Winter 2027-01-04–2027-03-07')

    const open = await edit(moved, { startsOn: '2027-03-01', endsOn: null })
    expect(open.lastDay).toBe('2027-05-31')

    const renamed = await edit(open, { name: 'Spring RCQ' })
    expect(renamed).toEqual({ ...open, name: 'Spring RCQ', version: 3 })

    await deleteSeason(db, admin, spring.id, 3)
    await setTimeZone(db, admin, { timeZone: 'America/New_York' })
    expect(await runs()).toEqual(['Summer 2027-06-01–open', 'Winter 2027-01-04–2027-05-31'])
    expect(await others()).toEqual(before)
    expect(await matchRows()).toEqual(matches)
  })

  it('a stale version gets stale_edit on edit and delete, and changes nothing', async () => {
    const { spring } = await addExample()
    await edit(spring, { name: 'Newer' })
    const before = await seasonRows()
    expect(await failure(edit(spring))).toBe('stale_edit')
    expect(await failure(deleteSeason(db, admin, spring.id, 0))).toBe('stale_edit')
    expect(await seasonRows()).toEqual(before)
  })

  it("only admins write; another team's, missing, or malformed season id is a 404", async () => {
    const { spring } = await addExample()
    const before = await seasonRows()
    const { name, startsOn, endsOn, version } = spring
    const body = { name: 'X', startsOn, endsOn, version }
    for (const role of ['member', 'team_sharer'] as const) {
      const who = viewer(teams.a, id(), role)
      for (const attempt of [
        createSeason(db, who, { format: 'pioneer', name, startsOn }),
        editSeason(db, who, spring.id, body),
        deleteSeason(db, who, spring.id, version),
        setTimeZone(db, who, { timeZone: 'UTC' }),
      ]) {
        expect(await failure(attempt)).toBe('forbidden')
      }
    }
    for (const [who, seasonId] of [
      [otherAdmin, spring.id],
      [admin, id()],
      [admin, 'abc'],
    ] as const) {
      expect(await failure(editSeason(db, who, seasonId, body))).toBe('not_found')
      expect(await failure(deleteSeason(db, who, seasonId, version))).toBe('not_found')
    }
    expect(await seasonRows()).toEqual(before)
    expect((await listSeasons(db, admin)).timeZone).toBe('America/Vancouver')
    // A UUID in capitals is the same season.
    const upper = await editSeason(db, admin, spring.id.toUpperCase(), body)
    expect(upper).toMatchObject({ id: spring.id, name: 'X' })
  })

  it('needs the timezone first, and takes only a name the database lists', async () => {
    await db.update(team).set({ timeZone: null }).where(eq(team.id, teams.a))
    expect(await listSeasons(db, admin)).toEqual({ timeZone: null, seasons: [] })
    const first = { name: 'First', startsOn: '2027-01-04' }
    expect(await failure(add(first))).toContain(`body ${TIME_ZONE_REQUIRED}`)
    for (const timeZone of ['FOO+5', 'Mars/Olympus', 'america/vancouver']) {
      expect(await failure(setTimeZone(db, admin, { timeZone }))).toContain(
        `timeZone ${TIME_ZONE_UNKNOWN}`,
      )
    }
    expect(await failure(add(first))).toContain(TIME_ZONE_REQUIRED)
    const timeZone = 'America/New_York'
    expect(await setTimeZone(db, admin, { timeZone })).toEqual({ timeZone })
    expect((await add(first)).name).toBe('First')
    expect((await listSeasons(db, otherAdmin)).timeZone).toBe('UTC')
  })
})

describe('two admins at once', () => {
  const spring = {
    format: 'modern' as const,
    name: 'Spring',
    startsOn: '2027-03-01',
    endsOn: '2027-04-30',
  }
  const april = { format: 'modern' as const, name: 'April', startsOn: '2027-04-15' }

  it('of two overlapping seasons saved together, exactly one is stored', async () => {
    const results = await Promise.all([
      failure(createSeason(db, admin, spring)),
      failure(createSeason(db, admin, april)),
    ])
    expect(results.filter((r) => r === 'resolved')).toHaveLength(1)
    expect(results.filter((r) => r.includes(SEASON_OVERLAP))).toHaveLength(1)
    expect(await seasonRows()).toHaveLength(1)
  })

  it('of two edits at one version, the one that waited is stale', async () => {
    const old = await add({ name: 'Old', startsOn: '2026-01-01' })
    let edits: Promise<string>[] = []
    await db.transaction(async (tx) => {
      await tx.select().from(team).where(eq(team.id, teams.a)).for('no key update')
      edits = [failure(edit(old, { name: 'One' })), failure(edit(old, { name: 'Two' }))]
      await waiting(2)
    })
    expect((await Promise.all(edits)).sort()).toEqual(['resolved', 'stale_edit'])
    expect(await seasonRows()).toMatchObject([{ version: 1 }])
  })

  it.each([
    ['create', (tx: NodePgDatabase) => createSeason(tx, admin, spring)],
    ['edit', (tx: NodePgDatabase, s: Season) => edit(s, { name: 'Renamed' }, tx)],
    ['delete', (tx: NodePgDatabase, s: Season) => deleteSeason(tx, admin, s.id, 0)],
    ['timezone', (tx: NodePgDatabase) => setTimeZone(tx, admin, { timeZone: 'UTC' })],
  ] as const)('an open %s makes a second season write wait, but not a match', async (_, write) => {
    const old = await add({ name: 'Old', startsOn: '2026-01-01', endsOn: '2026-01-31' })
    let second: Promise<string> | undefined
    await db.transaction(async (tx) => {
      await write(tx, old)
      expect((await logMatch()).outcome).toBe('W')
      let settled = false
      second = failure(createSeason(db, admin, { ...april, format: 'pioneer' })).finally(() => {
        settled = true
      })
      await waiting(1)
      expect(settled).toBe(false)
    })
    expect(await second).toBe('resolved')
  })
})

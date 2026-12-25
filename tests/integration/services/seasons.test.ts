import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { listSeasonsResponseSchema } from '../../../shared/contracts/seasons'
import { season } from '../../../server/db/schema/seasons'
import { team } from '../../../server/db/schema/team'
import { listSeasons } from '../../../server/services/seasons'
import { databaseUrl } from '../db/test-database'

const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 })
const db = drizzle(pool)
const teams = { a: randomUUID(), b: randomUUID() }
const memberOf = (teamId: string) => ({
  teamId,
  membershipId: randomUUID(),
  role: 'member' as const,
  displayName: 'Viewer',
})
const add = (over: Partial<typeof season.$inferInsert> & { name: string; startsOn: string }) =>
  db.insert(season).values({ teamId: teams.a, format: 'modern', ...over })
const setZone = (timeZone: string | null) =>
  db.update(team).set({ timeZone }).where(eq(team.id, teams.a))
/** `Name first–last` of each season, as listed. */
const runs = async () =>
  (await listSeasons(db, memberOf(teams.a))).seasons.map(
    (s) => `${s.name} ${s.startsOn}–${s.lastDay ?? 'open'}`,
  )

beforeAll(() =>
  db.insert(team).values([
    { id: teams.a, name: 'Seasons A' },
    { id: teams.b, name: 'Seasons B', timeZone: 'UTC' },
  ]),
)
beforeEach(async () => {
  await db.delete(season)
  await setZone('America/Vancouver')
})
afterAll(() => pool.end())

describe('listSeasons', () => {
  it('any member reads each format, latest first, with the worked-out last day (decision 2)', async () => {
    // The seasons of docs/seasons/SEASONS.md.
    await add({ name: 'Summer', startsOn: '2027-06-01' })
    await add({ name: 'Winter', startsOn: '2027-01-04' })
    await add({ name: 'Spring', startsOn: '2027-03-01', endsOn: '2027-04-30' })
    await add({ format: 'standard', name: 'Std', startsOn: '2027-04-15' })
    const list = listSeasonsResponseSchema.parse(await listSeasons(db, memberOf(teams.a)))
    expect(list.timeZone).toBe('America/Vancouver')
    expect(list.seasons.map((s) => [s.format, s.name, s.endsOn, s.lastDay])).toEqual([
      ['modern', 'Summer', null, null],
      ['modern', 'Spring', '2027-04-30', '2027-04-30'],
      ['modern', 'Winter', null, '2027-02-28'],
      ['standard', 'Std', null, null],
    ])
    // Another team sees none of them.
    expect(await listSeasons(db, memberOf(teams.b))).toEqual({ timeZone: 'UTC', seasons: [] })

    // Clearing Spring's last day runs it to 31 May; deleting it gives Winter those days.
    await db.update(season).set({ endsOn: null }).where(eq(season.name, 'Spring'))
    expect(await runs()).toContain('Spring 2027-03-01–2027-05-31')
    await db.delete(season).where(eq(season.name, 'Spring'))
    expect(await runs()).toContain('Winter 2027-01-04–2027-05-31')
  })

  it("status compares with today in the team's timezone, both ends included", async () => {
    const statusIn = async (timeZone: string, startsOn: string, endsOn: string | null) => {
      await db.delete(season)
      await setZone(timeZone)
      await add({ name: 'S', startsOn, endsOn })
      return (await listSeasons(db, memberOf(teams.a))).seasons[0]?.status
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
    const { seasons } = await listSeasons(db, memberOf(teams.a))
    expect(seasons.map((s) => [s.name, s.status])).toEqual([
      ['New', 'running'],
      ['Old', 'ended'],
    ])
  })

  it('a team with no timezone yet reads as null with no seasons', async () => {
    await setZone(null)
    expect(await listSeasons(db, memberOf(teams.a))).toEqual({ timeZone: null, seasons: [] })
  })
})

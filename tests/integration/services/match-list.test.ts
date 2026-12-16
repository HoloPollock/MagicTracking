import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  matchListPageSchema,
  matchListResponseSchema,
  matchResponseSchema,
} from '../../../shared/contracts/matches'
import { reportFiltersSchema } from '../../../shared/contracts/reports'
import { user } from '../../../server/db/schema/auth'
import { archetype, deck } from '../../../server/db/schema/catalog'
import { game, match } from '../../../server/db/schema/matches'
import { membership, team } from '../../../server/db/schema/team'
import type { ResolvedMembership } from '../../../server/policies/membership'
import { getMatch, listMatches } from '../../../server/services/match-list'
import { deleteMatch } from '../../../server/services/matches'
import { readSummary } from '../../../server/services/reports'
import { AppError } from '../../../server/utils/errors'
import { databaseUrl } from '../db/test-database'

const pool = new pg.Pool({ connectionString: databaseUrl, max: 3 })
const db = drizzle(pool)
const run = Math.random().toString(36).slice(2, 8)
const teamId = randomUUID()
const otherTeam = randomUUID()
const m = { me: randomUUID(), admin: randomUUID() }
const burn = randomUUID()
const murktide = randomUUID()
const decks = { mine: randomUUID(), admins: randomUUID() }
const otherArchetype = randomUUID()
const other = { membership: randomUUID(), deck: randomUUID() }
const created: string[] = []

const viewer = (membershipId: string, role: ResolvedMembership['role']): ResolvedMembership => ({
  membershipId,
  teamId,
  role,
  displayName: 'Viewer',
})
const me = viewer(m.me, 'member')
const admin = viewer(m.admin, 'admin')

const list = async (
  who: ResolvedMembership,
  filters: Record<string, string> = {},
  page: Record<string, string> = {},
) =>
  matchListResponseSchema.parse(
    await listMatches(db, who, reportFiltersSchema.parse(filters), matchListPageSchema.parse(page)),
  )
async function all(who: ResolvedMembership, filters: Record<string, string>, limit: string) {
  const seen: string[] = []
  let cursor: string | null = null
  let pages = 0
  do {
    const res = await list(who, filters, cursor ? { limit, cursor } : { limit })
    seen.push(...res.items.map((i) => i.id))
    cursor = res.nextCursor
    pages++
  } while (cursor)
  return { seen, pages }
}
const code = (p: Promise<unknown>) =>
  p.then(
    () => 'resolved',
    (e: unknown) => (e instanceof AppError ? e.code : String(e)),
  )

async function insertMatch(
  reporter: string,
  deckId: string,
  at: string,
  opponent: string | null,
  games: string[] = [],
) {
  const [row] = await db
    .insert(match)
    .values({
      teamId,
      reporterMembershipId: reporter,
      deckId,
      format: 'modern',
      ownArchetypeId: burn,
      opponentStatus: opponent ? 'known' : 'unknown',
      opponentArchetypeId: opponent,
      entryMode: games.length ? 'games' : 'match_only',
      outcome: 'W',
      loggedAt: sql`${at}::timestamptz`,
    })
    .returning({ id: match.id })
  if (!row) throw new Error('insert failed')
  if (games.length) {
    await db
      .insert(game)
      .values(games.map((result, i) => ({ matchId: row.id, ordinal: i + 1, result })))
  }
  created.push(row.id)
  return row.id
}

beforeAll(async () => {
  for (const k of ['me', 'admin', 'other']) {
    await db.insert(user).values({
      id: `ml-${k}-${run}`,
      name: 'Player',
      email: `google-ml-${k}-${run}@users.invalid`,
    })
  }
  await db.insert(team).values([
    { id: teamId, name: `List ${run}` },
    { id: otherTeam, name: `List other ${run}` },
  ])
  await db.insert(membership).values([
    { id: m.me, teamId, userId: `ml-me-${run}`, displayName: 'Test Me' },
    { id: m.admin, teamId, userId: `ml-admin-${run}`, displayName: 'Test Admin', role: 'admin' },
    {
      id: other.membership,
      teamId: otherTeam,
      userId: `ml-other-${run}`,
      displayName: 'Test Other',
    },
  ])
  const arch = (id: string, t: string, name: string) => ({
    id,
    teamId: t,
    format: 'modern',
    displayName: name,
    normalizedName: name.toLowerCase(),
    canonicalId: id,
  })
  await db
    .insert(archetype)
    .values([
      arch(burn, teamId, 'Burn'),
      arch(murktide, teamId, 'Murktide'),
      arch(otherArchetype, otherTeam, 'Burn'),
    ])
  await db.insert(deck).values([
    {
      id: decks.mine,
      teamId,
      ownerMembershipId: m.me,
      name: 'Mine',
      format: 'modern',
      archetypeId: burn,
    },
    {
      id: decks.admins,
      teamId,
      ownerMembershipId: m.admin,
      name: 'Admins',
      format: 'modern',
      archetypeId: burn,
    },
    {
      id: other.deck,
      teamId: otherTeam,
      ownerMembershipId: other.membership,
      name: 'Other',
      format: 'modern',
      archetypeId: otherArchetype,
    },
  ])
  // Another team's match, newer than all of ours: it must never appear in a page.
  await db.insert(match).values({
    teamId: otherTeam,
    reporterMembershipId: other.membership,
    deckId: other.deck,
    format: 'modern',
    ownArchetypeId: otherArchetype,
    opponentStatus: 'unknown',
    entryMode: 'match_only',
    outcome: 'W',
    loggedAt: sql`'2030-01-01 00:00:00+00'::timestamptz`,
  })
  // 25 matches: one microsecond apart, then five sharing one timestamp (the id breaks the tie).
  for (let i = 0; i < 20; i++) {
    const reporter = i % 4 === 0 ? m.admin : m.me
    await insertMatch(
      reporter,
      reporter === m.admin ? decks.admins : decks.mine,
      `2026-06-01 12:00:00.${String(i).padStart(6, '0')}+00`,
      i % 3 === 0 ? null : murktide,
    )
  }
  for (let i = 0; i < 5; i++)
    await insertMatch(m.me, decks.mine, '2026-06-02 08:00:00+00', murktide, ['W', 'L', 'W'])
})

afterAll(async () => {
  for (const t of [teamId, otherTeam]) {
    await db.execute(sql`DELETE FROM match WHERE team_id = ${t}`)
    for (const table of ['deck', 'archetype', 'membership'])
      await db.execute(sql`DELETE FROM ${sql.raw(table)} WHERE team_id = ${t}`)
    await db.execute(sql`DELETE FROM team WHERE id = ${t}`)
  }
  await db.execute(sql`DELETE FROM "user" WHERE id LIKE ${`ml-%-${run}`}`)
  await pool.end()
})

describe('listMatches', () => {
  it('pages newest first over every match, with no gap or duplicate, ties broken by id', async () => {
    const { seen, pages } = await all(me, { view: 'team' }, '10')
    expect(pages).toBe(3)
    expect(new Set(seen).size).toBe(25)
    const { rows } = await db.execute<{ id: string }>(
      sql`SELECT id FROM match WHERE team_id = ${teamId} ORDER BY logged_at DESC, id DESC`,
    )
    expect(seen).toEqual(rows.map((r) => r.id))
  })

  it('an insert between pages does not repeat or skip anything', async () => {
    const first = await list(me, { view: 'team' }, { limit: '10' })
    // Newer than everything, and one inside the second page's range.
    const newest = await insertMatch(m.me, decks.mine, '2026-07-01 00:00:00+00', null)
    const middle = await insertMatch(m.me, decks.mine, '2026-06-01 12:00:00.000010+00', null)
    const rest: string[] = []
    let cursor = first.nextCursor
    while (cursor) {
      const res = await list(me, { view: 'team' }, { limit: '10', cursor })
      rest.push(...res.items.map((i) => i.id))
      cursor = res.nextCursor
    }
    const ids = [...first.items.map((i) => i.id), ...rest]
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).not.toContain(newest)
    expect(ids).toContain(middle)
    await db.execute(sql`DELETE FROM match WHERE id IN (${newest}, ${middle})`)
  })

  it('returns full matches with games in order, and the default page size of 20', async () => {
    const res = await list(me, { view: 'team' })
    expect(res.items).toHaveLength(20)
    expect(res.items[0]).toMatchObject({
      deck: { id: decks.mine, name: 'Mine' },
      ownArchetype: { id: burn, displayName: 'Burn' },
      opponent: { kind: 'known', archetype: { id: murktide, displayName: 'Murktide' } },
      mode: 'games',
      games: ['W', 'L', 'W'],
      isOwn: true,
    })
  })

  it('isOwn is true only for the caller’s entries, admins included', async () => {
    const asMe = await all(me, { view: 'team' }, '50')
    const asAdmin = (await list(admin, { view: 'team' }, { limit: '50' })).items
    const own = (await list(me, { view: 'team' }, { limit: '50' })).items
    expect(asMe.seen).toHaveLength(25)
    expect(own.filter((i) => i.isOwn).every((i) => i.reporter.membershipId === m.me)).toBe(true)
    expect(own.filter((i) => !i.isOwn)).toHaveLength(5)
    expect(asAdmin.filter((i) => i.isOwn)).toHaveLength(5)
    expect(asAdmin.filter((i) => !i.isOwn).every((i) => i.reporter.membershipId === m.me)).toBe(
      true,
    )
  })

  it('applies the report filters', async () => {
    expect((await all(me, {}, '50')).seen).toHaveLength(20)
    const unknown = (
      await list(me, { view: 'team', opponentArchetype: 'unknown' }, { limit: '50' })
    ).items
    expect(unknown).toHaveLength(7)
    expect(unknown.every((i) => i.opponent.kind === 'unknown')).toBe(true)
  })

  it.each([
    ['garbage', 'not-a-cursor'],
    ['the wrong shape', Buffer.from(JSON.stringify({ at: 1 })).toString('base64url')],
    [
      'a bad timestamp',
      Buffer.from(JSON.stringify(['yesterday', randomUUID()])).toString('base64url'),
    ],
  ])('a cursor that is %s → 422', async (_, cursor) => {
    expect(await code(list(me, {}, { cursor }))).toBe('validation_failed')
  })

  it.each(['Asia/Kolkata', 'America/St_Johns'])(
    'pages the same in a %s session (offset carried in the cursor)',
    async (zone) => {
      const zoned = new pg.Pool({
        connectionString: databaseUrl,
        max: 1,
        options: `-c TimeZone=${zone}`,
      })
      try {
        const zdb = drizzle(zoned)
        const seen: string[] = []
        let cursor: string | null = null
        do {
          const res = await listMatches(
            zdb,
            me,
            reportFiltersSchema.parse({ view: 'team' }),
            matchListPageSchema.parse(cursor ? { limit: '7', cursor } : { limit: '7' }),
          )
          seen.push(...res.items.map((i) => i.id))
          cursor = res.nextCursor
        } while (cursor)
        expect(seen).toEqual((await all(me, { view: 'team' }, '50')).seen)
      } finally {
        await zoned.end()
      }
    },
  )

  it('another team’s id → 404', async () => {
    expect(await code(list(me, { view: 'team', opponentArchetype: otherArchetype }))).toBe(
      'not_found',
    )
  })

  it('caps the page size at 50', () => {
    expect(matchListPageSchema.safeParse({ limit: '51' }).success).toBe(false)
    expect(matchListPageSchema.safeParse({ limit: '0' }).success).toBe(false)
  })
})

describe('getMatch and deleteMatch (#173)', () => {
  const get = async (who: ResolvedMembership, id: string) =>
    matchResponseSchema.parse(await getMatch(db, who, id))
  const total = async (who: ResolvedMembership) =>
    (await readSummary(db, who, reportFiltersSchema.parse({ view: 'team' }))).total
  const gameCount = async (id: string) =>
    (await db.execute(sql`SELECT 1 FROM game WHERE match_id = ${id}`)).rowCount
  let otherTeamMatch = ''
  beforeAll(async () => {
    const [row] = await db
      .execute<{ id: string }>(sql`SELECT id FROM match WHERE team_id = ${otherTeam}`)
      .then((r) => r.rows)
    otherTeamMatch = row?.id ?? ''
  })

  it('returns any team match in the list shape; isOwn only for the reporter, admins included', async () => {
    const id = await insertMatch(m.me, decks.mine, '2026-06-03 08:00:00+00', murktide, [
      'L',
      'W',
      'D',
      'W',
    ])
    const listed = (await list(me, { view: 'team' })).items.find((i) => i.id === id)
    expect(await get(me, id)).toEqual(listed)
    expect(await get(me, id)).toMatchObject({ games: ['L', 'W', 'D', 'W'], isOwn: true })
    expect((await get(admin, id)).isOwn).toBe(false)
    const adminsOwn = await insertMatch(m.admin, decks.admins, '2026-06-03 09:00:00+00', null)
    expect((await get(admin, adminsOwn)).isOwn).toBe(true)
    expect((await get(me, adminsOwn)).isOwn).toBe(false)
  })

  it('another team’s, a missing, and a malformed id are the same 404', async () => {
    const MATCH_GONE = 'We can’t find that match. It may have been deleted.'
    expect(otherTeamMatch).not.toBe('')
    for (const id of [otherTeamMatch, randomUUID(), 'not-a-uuid', '']) {
      const err = (await getMatch(db, me, id).catch((e: unknown) => e)) as AppError
      expect([err.code, err.message]).toEqual(['not_found', MATCH_GONE])
      const del = (await deleteMatch(db, me, id).catch((e: unknown) => e)) as AppError
      expect([del.code, del.message]).toEqual(['not_found', MATCH_GONE])
    }
    expect((await db.execute(sql`SELECT 1 FROM match WHERE id = ${otherTeamMatch}`)).rowCount).toBe(
      1,
    )
  })

  it('a teammate’s match is 403 for everyone but its reporter, admins included, and is unchanged', async () => {
    const id = await insertMatch(m.me, decks.mine, '2026-06-03 10:00:00+00', null, ['W', 'W'])
    const before = await get(me, id)
    expect(await deleteMatch(db, admin, id).catch((e: unknown) => e)).toMatchObject({
      code: 'forbidden',
      message: 'Only the member who logged this match can change it.',
    })
    expect(await get(me, id)).toEqual(before)
    expect(await gameCount(id)).toBe(2)
  })

  it('the reporter deletes it with its games; it leaves get, the list, and the summary', async () => {
    const id = await insertMatch(m.me, decks.mine, '2026-06-03 11:00:00+00', murktide, [
      'W',
      'L',
      'W',
    ])
    const count = await total(me)
    await deleteMatch(db, me, id)
    expect(await code(getMatch(db, me, id))).toBe('not_found')
    expect(await gameCount(id)).toBe(0)
    expect((await all(me, { view: 'team' }, '50')).seen).not.toContain(id)
    expect(await total(me)).toBe(count - 1)
    // Deleting it again is a 404, not a second success.
    expect(await code(deleteMatch(db, me, id))).toBe('not_found')
  })
})

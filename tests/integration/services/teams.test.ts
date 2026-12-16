import { randomUUID } from 'node:crypto'
import { eq, inArray } from 'drizzle-orm'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'
import { setFlag } from '../../../server/cli/set-flag'
import { user } from '../../../server/db/schema/auth'
import { membership, team } from '../../../server/db/schema/team'
import { createTeam, listTeams } from '../../../server/services/teams'
import { createTeamResponseSchema } from '../../../shared/contracts/teams'

const pool = new pg.Pool({ connectionString: inject('databaseUrl'), max: 6 })
const db = drizzle(pool)
const run = Math.random().toString(36).slice(2, 8)
const u = (k: string) => `teams-${k}-${run}`
const users = ['lister', 'capper', 'racer', 'none', 'alone', 'founder'].map(u)
const firstTeam = randomUUID()
const removedTeam = randomUUID()
const othersTeam = randomUUID()
const input = (name = 'Testing') => ({ name, displayName: 'Me' })

const codeOf = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { code?: string }) => e.code ?? String(e),
  )

/** A global flag row would leak into other files, so it is written in a rolled-back transaction. */
async function isolated(fn: (tx: NodePgDatabase) => Promise<void>) {
  const rollback = new Error('rollback')
  await db
    .transaction(async (tx) => {
      await fn(tx as unknown as NodePgDatabase)
      throw rollback
    })
    .catch((e: unknown) => {
      if (e !== rollback) throw e
    })
}

beforeAll(async () => {
  for (const id of users) {
    await db.insert(user).values({ id, name: 'Player', email: `google-${id}@users.invalid` })
  }
  // The first-admin team (no creator), a team the capper created but was removed from (the
  // founder is still active there), and a team the founder created that the capper joined.
  await db.insert(team).values([
    { id: firstTeam, name: `First ${run}` },
    { id: removedTeam, name: `Removed ${run}`, createdByUserId: u('capper') },
    { id: othersTeam, name: `Others ${run}`, createdByUserId: u('founder') },
  ])
  await db.insert(membership).values([
    { teamId: firstTeam, userId: u('lister'), displayName: 'Lister', role: 'admin' },
    { teamId: firstTeam, userId: u('capper'), displayName: 'Capper', role: 'admin' },
    { teamId: firstTeam, userId: u('none'), displayName: 'Mate' },
    {
      teamId: removedTeam,
      userId: u('capper'),
      displayName: 'Capper',
      role: 'admin',
      status: 'removed',
      removedAt: new Date(),
    },
    { teamId: removedTeam, userId: u('founder'), displayName: 'Founder' },
    { teamId: othersTeam, userId: u('founder'), displayName: 'Founder', role: 'admin' },
    { teamId: othersTeam, userId: u('capper'), displayName: 'Capper' },
  ])
})

afterAll(async () => {
  const teamIds = (
    await db
      .select({ id: membership.teamId })
      .from(membership)
      .where(inArray(membership.userId, users))
  ).map((r) => r.id)
  await db.delete(membership).where(inArray(membership.teamId, teamIds))
  await db.delete(team).where(inArray(team.id, teamIds))
  await db.delete(user).where(inArray(user.id, users))
  await pool.end()
})

describe('GET /teams (listTeams)', () => {
  it('a user with no active membership gets an empty list and the flags', async () => {
    expect(await listTeams(db, u('alone'))).toEqual({
      teams: [],
      flags: { example: false, multiTeam: false },
    })
  })

  it('lists only active memberships, own role and name, nothing about other members', async () => {
    const created = await createTeam(db, u('lister'), input('Lister Two'))
    await db.insert(membership).values({
      teamId: removedTeam,
      userId: u('lister'),
      displayName: 'Old',
      status: 'removed',
      removedAt: new Date(),
    })
    expect((await listTeams(db, u('lister'))).teams).toEqual([
      { teamId: firstTeam, name: `First ${run}`, role: 'admin', displayName: 'Lister' },
      { teamId: created.teamId, name: 'Lister Two', role: 'admin', displayName: 'Me' },
    ])
  })

  it('returns the global flags only, not team or membership overrides', async () => {
    await isolated(async (tx) => {
      await setFlag(tx, 'multiTeam', true, { scope: 'global' })
      await setFlag(tx, 'example', true, { scope: 'team', id: firstTeam })
      expect((await listTeams(tx, u('lister'))).flags).toEqual({ example: false, multiTeam: true })
    })
  })
})

describe('POST /teams (createTeam)', () => {
  it('makes the caller admin of a new team named by them; names need not be unique', async () => {
    const a = await createTeam(db, u('none'), input())
    const b = await createTeam(db, u('none'), input())
    expect(createTeamResponseSchema.parse(a)).toEqual({
      teamId: expect.any(String),
      name: 'Testing',
      role: 'admin',
      displayName: 'Me',
    })
    expect(b.teamId).not.toBe(a.teamId)
    const rows = await db
      .select({ createdBy: team.createdByUserId })
      .from(team)
      .where(inArray(team.id, [a.teamId, b.teamId]))
    expect(rows).toEqual([{ createdBy: u('none') }, { createdBy: u('none') }])
  })

  it('refuses the 4th; the first-admin team, a joined one and a removed one do not count; removal frees a slot', async () => {
    // capper: admin of the first team (no creator), active in a team another user created, and
    // removed from a team they created where another member is still active.
    const made = []
    for (let i = 0; i < 3; i++) made.push(await createTeam(db, u('capper'), input(`Cap ${i}`)))
    const refused = await createTeam(db, u('capper'), input()).catch((e: unknown) => e)
    expect(refused).toMatchObject({ code: 'team_limit_reached', status: 409 })
    await db
      .update(membership)
      .set({ status: 'removed', removedAt: new Date() })
      .where(inArray(membership.teamId, [made[0]!.teamId]))
    expect(await codeOf(createTeam(db, u('capper'), input()))).toBe('ok')
    expect(await codeOf(createTeam(db, u('capper'), input()))).toBe('team_limit_reached')
  })

  it('a user erased since sign-in is unauthenticated, and nothing is created', async () => {
    const name = `Erased ${run}`
    expect(await codeOf(createTeam(db, u('erased'), input(name)))).toBe('unauthenticated')
    expect(await db.$count(team, eq(team.name, name))).toBe(0)
  })

  it('concurrent creates by one user stop at 3', async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) => codeOf(createTeam(db, u('racer'), input(`Race ${i}`)))),
    )
    expect(results.sort()).toEqual(['ok', 'ok', 'ok', 'team_limit_reached', 'team_limit_reached'])
  })
})

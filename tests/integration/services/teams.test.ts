import { randomUUID } from 'node:crypto'
import { eq, inArray, sql } from 'drizzle-orm'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setFlag } from '../../../server/cli/set-flag'
import { user } from '../../../server/db/schema/auth'
import { invite, membership, team } from '../../../server/db/schema/team'
import { resolveMembership } from '../../../server/policies/membership'
import { hashInviteToken, redeemInvite } from '../../../server/services/access'
import { createTeam, leaveTeam, listTeams } from '../../../server/services/teams'
import { bootstrapResponseSchema } from '../../../shared/contracts/bootstrap'
import { createTeamResponseSchema, teamsResponseSchema } from '../../../shared/contracts/teams'
import { readBootstrap } from '../../../server/services/bootstrap'
import { databaseUrl } from '../db/test-database'

const pool = new pg.Pool({ connectionString: databaseUrl, max: 6 })
const db = drizzle(pool)
const run = Math.random().toString(36).slice(2, 8)
const u = (k: string) => `teams-${k}-${run}`
const users = [
  'lister',
  'capper',
  'racer',
  'none',
  'alone',
  'solo',
  'boss',
  'leaver',
  'adminA',
  'adminB',
  'stayer',
  'founder',
  'exiled',
  'quitter',
].map(u)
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
  await db.delete(invite).where(inArray(invite.teamId, teamIds))
  await db.delete(membership).where(inArray(membership.teamId, teamIds))
  await db.delete(team).where(inArray(team.id, teamIds))
  await db.delete(user).where(inArray(user.id, users))
  await pool.end()
})

describe('GET /teams (listTeams)', () => {
  it('a user with no membership gets an empty list, the flags, and no removed team', async () => {
    expect(await listTeams(db, u('alone'))).toEqual({
      teams: [],
      flags: { example: false, matchDetails: false, seasons: false },
      removedFrom: null,
    })
  })

  it('with none active, removedFrom names the most recently created membership’s team only (#477)', async () => {
    await db.insert(membership).values([
      {
        teamId: firstTeam,
        userId: u('exiled'),
        displayName: 'Exiled',
        status: 'removed',
        removedAt: new Date(),
        createdAt: new Date('2026-01-01'),
      },
      {
        teamId: removedTeam,
        userId: u('exiled'),
        displayName: 'Exiled',
        status: 'removed',
        removedAt: new Date(),
        createdAt: new Date('2026-02-01'),
      },
    ])
    // Exactly these keys: nothing about the team's members, ID, or size.
    expect(await listTeams(db, u('exiled'))).toEqual({
      teams: [],
      flags: { example: false, matchDetails: false, seasons: false },
      removedFrom: { teamName: `Removed ${run}` },
    })
  })

  it('a team the caller left and emptied still names it (#477)', async () => {
    const { teamId } = await createTeam(db, u('quitter'), input('Quit team'))
    await leaveTeam(db, await resolveMembership(db, { id: u('quitter') }, teamId))
    expect((await listTeams(db, u('quitter'))).removedFrom).toEqual({ teamName: 'Quit team' })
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
    // Removed from one team but active in others: nothing to report (#477).
    expect((await listTeams(db, u('lister'))).removedFrom).toBeNull()
  })

  it('returns the global flags only, not team or membership overrides', async () => {
    await isolated(async (tx) => {
      await setFlag(tx, 'seasons', true, { scope: 'global' })
      await setFlag(tx, 'example', true, { scope: 'team', id: firstTeam })
      expect((await listTeams(tx, u('lister'))).flags).toEqual({
        example: false,
        matchDetails: false,
        seasons: true,
      })
    })
  })

  it('a row left by a retired flag is ignored here and in bootstrap (#635)', async () => {
    await isolated(async (tx) => {
      await tx.execute(sql`INSERT INTO feature_flag (key, scope, enabled)
        VALUES ('retiredFlag', 'global', true)`)
      const flags = { example: false, matchDetails: false, seasons: false }
      expect(teamsResponseSchema.parse(await listTeams(tx, u('lister'))).flags).toEqual(flags)
      const viewer = await resolveMembership(tx, { id: u('lister') }, firstTeam)
      expect(bootstrapResponseSchema.parse(await readBootstrap(tx, viewer)).flags).toEqual(flags)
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

describe('DELETE /teams/:teamId/me (leaveTeam)', () => {
  const viewerOf = (userId: string, teamId: string) => resolveMembership(db, { id: userId }, teamId)
  const statusOf = async (userId: string, teamId: string) =>
    (await viewerOf(userId, teamId).then(
      () => 'active',
      (e: { code: string }) => e.code,
    )) as string
  const emptiedAt = async (teamId: string) =>
    (await db.select({ at: team.emptiedAt }).from(team).where(eq(team.id, teamId)))[0]?.at
  const sessions = async (userId: string) =>
    (
      await db.execute<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM session WHERE user_id = ${userId}`,
      )
    ).rows[0]!.n
  const addSession = (userId: string) =>
    db.execute(sql`INSERT INTO session (id, expires_at, token, user_id)
      VALUES (${randomUUID()}, now() + interval '1 day', ${randomUUID()}, ${userId})`)
  const token = (k: string) => `${k}-${run}-`.padEnd(40, 'x')
  const addInvite = async (teamId: string, creatorMembershipId: string, k: string) => {
    await db
      .insert(invite)
      .values({ teamId, creatorMembershipId, tokenHash: hashInviteToken(token(k)) })
    return token(k)
  }

  it('the sole member leaves: team marked empty, invites revoked, still signed in, slot freed', async () => {
    const teams = []
    for (let i = 0; i < 3; i++) teams.push(await createTeam(db, u('solo'), input(`Solo ${i}`)))
    expect(await codeOf(createTeam(db, u('solo'), input()))).toBe('team_limit_reached')
    const left = teams[0]!.teamId
    const me = await viewerOf(u('solo'), left)
    await addInvite(left, me.membershipId, 'solo')
    await addSession(u('solo'))
    await leaveTeam(db, me)
    expect(await statusOf(u('solo'), left)).toBe('access_removed')
    expect(await emptiedAt(left)).toBeInstanceOf(Date)
    const [inv] = await db
      .select({ revokedAt: invite.revokedAt })
      .from(invite)
      .where(eq(invite.teamId, left))
    expect(inv?.revokedAt).toBeInstanceOf(Date)
    expect(await sessions(u('solo'))).toBe(1)
    expect((await listTeams(db, u('solo'))).teams.map((t) => t.teamId)).not.toContain(left)
    expect(await codeOf(createTeam(db, u('solo'), input()))).toBe('ok')
  })

  it('the last admin with other members is refused; a member leaves without emptying the team', async () => {
    const { teamId } = await createTeam(db, u('boss'), input('Boss team'))
    const boss = await viewerOf(u('boss'), teamId)
    const bossInvite = await addInvite(teamId, boss.membershipId, 'boss')
    const joined = await redeemInvite(
      db,
      { id: u('leaver'), displayName: 'Leaver' },
      { token: bossInvite },
    )
    expect(joined.outcome).toBe('joined')

    const refused = await leaveTeam(db, boss).catch((e: unknown) => e)
    expect(refused).toMatchObject({
      code: 'validation_failed',
      fieldErrors: { body: [{ code: 'last_admin' }] },
    })
    expect(await statusOf(u('boss'), teamId)).toBe('active')

    await addSession(u('leaver'))
    await leaveTeam(db, await viewerOf(u('leaver'), teamId))
    expect(await statusOf(u('leaver'), teamId)).toBe('access_removed')
    expect(await emptiedAt(teamId)).toBeNull()
    expect(await sessions(u('leaver'))).toBe(1)
    // Coming back needs an admin to restore them; an invite does not reactivate the membership.
    const back = await redeemInvite(
      db,
      { id: u('leaver'), displayName: 'Leaver' },
      { token: bossInvite },
    )
    expect(back.outcome).toBe('access_removed')
    // A leave racing an admin removal finds no active membership.
    expect(await codeOf(leaveTeam(db, { ...boss, membershipId: randomUUID() }))).toBe(
      'access_removed',
    )
  })

  it('two admins leaving at once cannot leave the other members without an admin', async () => {
    const { teamId } = await createTeam(db, u('adminA'), input('Two admins'))
    await db.insert(membership).values([
      { teamId, userId: u('adminB'), displayName: 'B', role: 'admin' },
      { teamId, userId: u('stayer'), displayName: 'C' },
    ])
    const [a, b] = [await viewerOf(u('adminA'), teamId), await viewerOf(u('adminB'), teamId)]
    const results = await Promise.all([codeOf(leaveTeam(db, a)), codeOf(leaveTeam(db, b))])
    expect(results.sort()).toEqual(['ok', 'validation_failed'])
  })
})

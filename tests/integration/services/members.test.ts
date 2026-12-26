import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, describe, expect, it } from 'vitest'
import { matchListPageSchema } from '../../../shared/contracts/matches'
import { playersQuerySchema, reportFiltersSchema } from '../../../shared/contracts/reports'
import { LAST_ADMIN, memberListResponseSchema, memberSchema } from '../../../shared/contracts/team'
import { match } from '../../../server/db/schema/matches'
import { membership } from '../../../server/db/schema/team'
import type { ResolvedMembership } from '../../../server/policies/membership'
import { resolveMembership } from '../../../server/policies/membership'
import { listMatches } from '../../../server/services/match-list'
import { listMembers, renameSelf, updateMember } from '../../../server/services/members'
import { readPlayers } from '../../../server/services/reports'
import { leaveTeam } from '../../../server/services/teams'
import { AppError } from '../../../server/utils/errors'
import { queued } from '../db/lock-waits'
import { databaseUrl } from '../db/test-database'

const pool = new pg.Pool({ connectionString: databaseUrl, max: 6 })
const db = drizzle(pool)
const run = Math.random().toString(36).slice(2, 8)
const teams: string[] = []
type Role = ResolvedMembership['role']

const signIn = (userId: string) =>
  db.execute(sql`INSERT INTO session (id, expires_at, token, user_id)
    VALUES (${randomUUID()}, now() + interval '1 day', ${randomUUID()}, ${userId})`)

/** A fresh team with one membership per entry; each user also gets a session. */
async function setup(spec: Record<string, Role | 'removed'>) {
  const teamId = randomUUID()
  teams.push(teamId)
  await db.execute(sql`INSERT INTO team (id, name) VALUES (${teamId}, ${`Members ${run}`})`)
  const v: Record<string, ResolvedMembership & { userId: string }> = {}
  for (const [k, r] of Object.entries(spec)) {
    const userId = `mem-${k}-${randomUUID()}`
    const membershipId = randomUUID()
    const role: Role = r === 'removed' ? 'member' : r
    await db.execute(
      sql`INSERT INTO "user" (id, name, email) VALUES (${userId}, 'P', ${`${userId}@users.invalid`})`,
    )
    await db.execute(sql`INSERT INTO membership (id, team_id, user_id, display_name, role, status, removed_at)
      VALUES (${membershipId}, ${teamId}, ${userId}, ${`Test ${k}`}, ${role},
        ${r === 'removed' ? 'removed' : 'active'}, ${r === 'removed' ? sql`now()` : null})`)
    await signIn(userId)
    v[k] = { membershipId, teamId, role, displayName: `Test ${k}`, userId }
  }
  return v
}

const code = (p: Promise<unknown>) =>
  p.then(
    () => 'resolved',
    (e: unknown) =>
      e instanceof AppError
        ? [e.code, ...Object.values(e.fieldErrors ?? {}).map((f) => f[0]?.code)].join(':')
        : String(e),
  )
const roleOf = async (id: string) =>
  (await db.execute(sql`SELECT role, status FROM membership WHERE id = ${id}`)).rows[0]
const sessions = async (userId: string) =>
  Number(
    (await db.execute(sql`SELECT count(*)::int AS n FROM session WHERE user_id = ${userId}`))
      .rows[0]!.n,
  )

/** An active, never-expiring invite created by `creator`; returns its id. */
async function makeInvite(creator: ResolvedMembership) {
  const id = randomUUID()
  await db.execute(sql`INSERT INTO invite (id, team_id, creator_membership_id, token_hash)
    VALUES (${id}, ${creator.teamId}, ${creator.membershipId}, ${randomUUID()})`)
  return id
}
const isRevoked = async (id: string) =>
  (await db.execute(sql`SELECT revoked_at FROM invite WHERE id = ${id}`)).rows[0]!.revoked_at !==
  null

afterAll(async () => {
  for (const t of teams) {
    const users = (await db.execute(sql`SELECT user_id FROM membership WHERE team_id = ${t}`)).rows
    await db.execute(
      sql`DELETE FROM game WHERE match_id IN (SELECT id FROM match WHERE team_id = ${t})`,
    )
    for (const table of [
      'match',
      'member_preference',
      'deck',
      'archetype',
      'invite',
      'membership',
    ]) {
      await db.execute(sql`DELETE FROM ${sql.identifier(table)} WHERE team_id = ${t}`)
    }
    await db.execute(sql`DELETE FROM team WHERE id = ${t}`)
    // Sessions go with their user (ON DELETE CASCADE).
    for (const u of users) await db.execute(sql`DELETE FROM "user" WHERE id = ${String(u.user_id)}`)
  }
  await pool.end()
})

describe('listMembers', () => {
  it('every active member sees the roster, former members included, with isSelf', async () => {
    const v = await setup({ admin: 'admin', member: 'member', gone: 'removed' })
    const other = await setup({ x: 'admin' })
    const list = memberListResponseSchema.parse(await listMembers(db, v.member!))
    expect(list.members.map((m) => [m.displayName, m.status, m.isSelf])).toEqual([
      ['Test admin', 'active', false],
      ['Test member', 'active', true],
      ['Test gone', 'removed', false],
    ])
    expect(list.members[2]!.removedAt).not.toBeNull()
    expect(JSON.stringify(list)).not.toMatch(/users\.invalid|mem-/)
    expect(JSON.stringify(list)).not.toContain(other.x!.membershipId)
  })
})

describe('updateMember', () => {
  it('admin changes a role; members and sharers are forbidden; bad ids are not found', async () => {
    const v = await setup({ admin: 'admin', sharer: 'team_sharer', member: 'member' })
    const other = await setup({ x: 'member' })
    const promoted = memberSchema.parse(
      await updateMember(db, v.admin!, v.member!.membershipId, { role: 'team_sharer' }),
    )
    expect(promoted).toMatchObject({ role: 'team_sharer', status: 'active', isSelf: false })
    expect(await code(updateMember(db, v.sharer!, v.admin!.membershipId, { role: 'member' }))).toBe(
      'forbidden',
    )
    const member = { ...v.member!, role: 'member' as const }
    expect(await code(updateMember(db, member, v.sharer!.membershipId, { role: 'admin' }))).toBe(
      'forbidden',
    )
    expect(await roleOf(v.sharer!.membershipId)).toMatchObject({ role: 'team_sharer' })
    for (const id of [randomUUID(), 'nope', other.x!.membershipId]) {
      expect(await code(updateMember(db, v.admin!, id, { role: 'admin' }))).toBe('not_found')
    }
  })

  it('the last active admin cannot be demoted or removed, even by themself', async () => {
    const v = await setup({ admin: 'admin', gone: 'removed' })
    const self = v.admin!.membershipId
    expect(await code(updateMember(db, v.admin!, self, { role: 'member' }))).toBe(
      `validation_failed:${LAST_ADMIN}`,
    )
    expect(await code(updateMember(db, v.admin!, self, { status: 'removed' }))).toBe(
      `validation_failed:${LAST_ADMIN}`,
    )
    expect(await roleOf(self)).toEqual({ role: 'admin', status: 'active' })
    expect(await sessions(v.admin!.userId)).toBe(1)
  })

  it('with two admins, one may demote or remove the other, but not both', async () => {
    const v = await setup({ a: 'admin', b: 'admin' })
    await updateMember(db, v.a!, v.b!.membershipId, { role: 'member' })
    expect(await code(updateMember(db, v.a!, v.a!.membershipId, { role: 'member' }))).toBe(
      `validation_failed:${LAST_ADMIN}`,
    )
    // The demoted admin has lost authority at once.
    const b = await resolveMembership(db, { id: v.b!.userId }, v.b!.teamId)
    expect(await code(updateMember(db, b, v.a!.membershipId, { status: 'removed' }))).toBe(
      'forbidden',
    )
  })

  it('an admin demoted mid-request (stale viewer) is rejected inside the transaction', async () => {
    const v = await setup({ a: 'admin', b: 'admin', c: 'member' })
    const staleB = v.b! // resolved while b was still an admin
    await updateMember(db, v.a!, v.b!.membershipId, { role: 'member' })
    expect(await code(updateMember(db, staleB, v.c!.membershipId, { role: 'team_sharer' }))).toBe(
      'forbidden',
    )
    expect(await roleOf(v.c!.membershipId)).toEqual({ role: 'member', status: 'active' })
  })

  it.each([
    ['each demotes the other', 'a', 'b'],
    ['one admin demotes both', 'a', 'a'],
  ])('concurrent demotions of the last two admins (%s): exactly one succeeds', async (_, x, y) => {
    const v = await setup({ a: 'admin', b: 'admin' })
    // Hold the admin rows in another transaction so both calls are in flight before either runs.
    const holder = await pool.connect()
    await holder.query('BEGIN')
    await holder.query('SELECT 1 FROM membership WHERE team_id = $1 FOR UPDATE', [v.a!.teamId])
    const pending = Promise.all([
      code(updateMember(db, v.a!, v.b!.membershipId, { role: 'member' })),
      code(updateMember(db, v[x === y ? 'a' : 'b']!, v.a!.membershipId, { role: 'member' })),
    ])
    await new Promise((r) => setTimeout(r, 100))
    await holder.query('COMMIT')
    holder.release()
    const results = await pending
    expect(results.filter((r) => r === 'resolved')).toHaveLength(1)
    const admins = await db.execute(
      sql`SELECT 1 FROM membership WHERE team_id = ${v.a!.teamId} AND role = 'admin' AND status = 'active'`,
    )
    expect(admins.rows).toHaveLength(1)
  })

  it('removal signs the member out, stops their links, and keeps their history', async () => {
    const v = await setup({ admin: 'admin', sharer: 'team_sharer' })
    const s = v.sharer!
    const link = await makeInvite(s)
    await signIn(s.userId)
    const arch = randomUUID()
    const deckId = randomUUID()
    await db.execute(sql`INSERT INTO archetype (id, team_id, format, display_name, normalized_name, canonical_id)
      VALUES (${arch}, ${s.teamId}, 'modern', 'Burn', 'burn', ${arch})`)
    await db.execute(sql`INSERT INTO deck (id, team_id, owner_membership_id, name, format, archetype_id)
      VALUES (${deckId}, ${s.teamId}, ${s.membershipId}, 'Burn', 'modern', ${arch})`)
    await db.insert(match).values({
      teamId: s.teamId,
      reporterMembershipId: s.membershipId,
      deckId,
      format: 'modern',
      ownArchetypeId: arch,
      opponentStatus: 'unknown',
      entryMode: 'match_only',
      outcome: 'W',
    })

    const removed = await updateMember(db, v.admin!, s.membershipId, { status: 'removed' })
    expect(removed).toMatchObject({ status: 'removed', role: 'team_sharer' })
    expect(removed.removedAt).not.toBeNull()
    expect(await sessions(s.userId)).toBe(0)
    expect(await sessions(v.admin!.userId)).toBe(1)
    expect(await code(resolveMembership(db, { id: s.userId }, s.teamId))).toBe('access_removed')
    expect(await isRevoked(link)).toBe(true)

    const matches = await listMatches(
      db,
      v.admin!,
      reportFiltersSchema.parse({ view: 'team' }),
      matchListPageSchema.parse({}),
    )
    expect(matches.items).toHaveLength(1)
    expect(JSON.stringify(matches.items[0])).toContain('Test sharer')
    const players = await readPlayers(db, v.admin!, playersQuerySchema.parse({}))
    expect(players.rows.map((p) => [p.player.displayName, p.player.formerMember])).toEqual([
      ['Test sharer', true],
    ])

    // Removing again is a no-op that keeps the first removal time.
    const again = await updateMember(db, v.admin!, s.membershipId, { status: 'removed' })
    expect(again.removedAt).toBe(removed.removedAt)
  })

  it('removal keeps the sessions of a user still active in another team (MULTI_TEAM §7)', async () => {
    const a = await setup({ admin: 'admin', s: 'member' })
    const b = await setup({ admin: 'admin' })
    const userId = a.s!.userId
    await db.execute(sql`INSERT INTO membership (team_id, user_id, display_name)
      VALUES (${b.admin!.teamId}, ${userId}, 'Elsewhere')`)
    await updateMember(db, a.admin!, a.s!.membershipId, { status: 'removed' })
    expect(await sessions(userId)).toBe(1)
    // Access to the team they were removed from still ends at once; the other team still works.
    expect(await code(resolveMembership(db, { id: userId }, a.admin!.teamId))).toBe(
      'access_removed',
    )
    expect(await code(resolveMembership(db, { id: userId }, b.admin!.teamId))).toBe('resolved')
  })

  it('removing someone who already left keeps them signed in', async () => {
    const v = await setup({ admin: 'admin', sharer: 'team_sharer' })
    const { membershipId, userId } = v.sharer!
    const link = await makeInvite(v.sharer!)
    await leaveTeam(db, v.sharer!)
    const { members } = await listMembers(db, v.admin!)
    const left = members.find((m) => m.membershipId === membershipId)!

    const removed = await updateMember(db, v.admin!, membershipId, { status: 'removed' })
    expect(await sessions(userId)).toBe(1)
    expect(removed).toEqual(left)
    expect(await isRevoked(link)).toBe(true)
  })

  describe('a member leaves while an admin removes them', () => {
    async function race() {
      const v = await setup({ admin: 'admin', member: 'member' })
      const { membershipId, userId } = v.member!
      return {
        userId,
        membershipId,
        leave: () => code(leaveTeam(db, v.member!)),
        remove: () => code(updateMember(db, v.admin!, membershipId, { status: 'removed' })),
      }
    }

    it('leave first: the waiting removal succeeds and keeps their session', async () => {
      const { userId, membershipId, leave, remove } = await race()
      expect(await queued(db, membership, membershipId, leave, remove)).toEqual([
        'resolved',
        'resolved',
      ])
      expect(await roleOf(membershipId)).toEqual({ role: 'member', status: 'removed' })
      expect(await sessions(userId)).toBe(1)
    })

    it('removal first: the waiting leave is refused and their sessions have ended', async () => {
      const { userId, membershipId, leave, remove } = await race()
      expect(await queued(db, membership, membershipId, remove, leave)).toEqual([
        'resolved',
        'access_removed',
      ])
      expect(await roleOf(membershipId)).toEqual({ role: 'member', status: 'removed' })
      expect(await sessions(userId)).toBe(0)
    })
  })

  it('an admin leaving while they remove the only other admin: the removal saves, the leave is refused', async () => {
    const v = await setup({ a: 'admin', b: 'admin', member: 'member' })
    const { membershipId } = v.a!
    const removeB = () => code(updateMember(db, v.a!, v.b!.membershipId, { status: 'removed' }))
    const leave = () => code(leaveTeam(db, v.a!))
    expect(await queued(db, membership, membershipId, removeB, leave)).toEqual([
      'resolved',
      `validation_failed:${LAST_ADMIN}`,
    ])
    expect(await roleOf(membershipId)).toEqual({ role: 'admin', status: 'active' })
    expect(await roleOf(v.b!.membershipId)).toEqual({ role: 'admin', status: 'removed' })
  })

  it('the only admin steps down while they promote a member: both save', async () => {
    const v = await setup({ admin: 'admin', c: 'member' })
    const { membershipId } = v.admin!
    const promoteC = () => code(updateMember(db, v.admin!, v.c!.membershipId, { role: 'admin' }))
    const stepDown = () => code(updateMember(db, v.admin!, membershipId, { role: 'member' }))
    expect(await queued(db, membership, membershipId, promoteC, stepDown)).toEqual([
      'resolved',
      'resolved',
    ])
    expect(await roleOf(membershipId)).toEqual({ role: 'member', status: 'active' })
    expect(await roleOf(v.c!.membershipId)).toEqual({ role: 'admin', status: 'active' })
  })

  it('removing someone again keeps the session of a later sign-in', async () => {
    const v = await setup({ admin: 'admin', sharer: 'team_sharer' })
    const { membershipId, userId } = v.sharer!
    const removed = await updateMember(db, v.admin!, membershipId, { status: 'removed' })
    expect(await sessions(userId)).toBe(0)
    await signIn(userId)
    const link = await makeInvite(v.sharer!)

    const again = await updateMember(db, v.admin!, membershipId, { status: 'removed' })
    expect(await sessions(userId)).toBe(1)
    expect(again).toEqual(removed)
    expect(await isRevoked(link)).toBe(true)
  })

  it('demotion to member stops their links; a sharer → admin change keeps them', async () => {
    const v = await setup({ admin: 'admin', s1: 'team_sharer', s2: 'team_sharer' })
    const l1 = await makeInvite(v.s1!)
    const l2 = await makeInvite(v.s2!)
    await updateMember(db, v.admin!, v.s1!.membershipId, { role: 'member' })
    await updateMember(db, v.admin!, v.s2!.membershipId, { role: 'admin' })
    expect(await isRevoked(l1)).toBe(true)
    expect(await isRevoked(l2)).toBe(false)
  })

  it('restore brings a removed member back as a member; restoring an active one is a no-op', async () => {
    const v = await setup({ admin: 'admin', gone: 'removed', member: 'member' })
    await db.execute(sql`UPDATE membership SET role = 'admin' WHERE id = ${v.gone!.membershipId}`)
    const restored = await updateMember(db, v.admin!, v.gone!.membershipId, { status: 'active' })
    expect(restored).toMatchObject({ status: 'active', role: 'member', removedAt: null })
    expect((await resolveMembership(db, { id: v.gone!.userId }, v.gone!.teamId)).role).toBe(
      'member',
    )
    const same = await updateMember(db, v.admin!, v.member!.membershipId, { status: 'active' })
    expect(same).toMatchObject({ status: 'active', role: 'member', removedAt: null })
  })

  it('removing and restoring a member keeps their last-deck preference (#514)', async () => {
    const v = await setup({ admin: 'admin', member: 'member' })
    const { membershipId, teamId } = v.member!
    await db.execute(
      sql`INSERT INTO member_preference (membership_id, team_id) VALUES (${membershipId}, ${teamId})`,
    )
    const kept = async () =>
      (await db.execute(sql`SELECT 1 FROM member_preference WHERE membership_id = ${membershipId}`))
        .rowCount
    await updateMember(db, v.admin!, membershipId, { status: 'removed' })
    expect(await kept()).toBe(1)
    await updateMember(db, v.admin!, membershipId, { status: 'active' })
    expect(await kept()).toBe(1)
  })
})

describe('renameSelf', () => {
  it('a member removed mid-request (stale viewer) is refused and keeps their name', async () => {
    const v = await setup({ gone: 'removed' })
    // The viewer was resolved while still active; the removal landed before the update.
    expect(await code(renameSelf(db, v.gone!, 'New'))).toBe('access_removed')
    expect(
      (
        await db.execute(
          sql`SELECT display_name FROM membership WHERE id = ${v.gone!.membershipId}`,
        )
      ).rows[0],
    ).toEqual({ display_name: 'Test gone' })
  })
})

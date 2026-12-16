import { randomUUID } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { joinResponseSchema } from '../../../shared/contracts/access'
import { user } from '../../../server/db/schema/auth'
import { invite, membership, team } from '../../../server/db/schema/team'
import { hashInviteToken, redeemInvite } from '../../../server/services/access'
import { databaseUrl } from '../db/test-database'

// BACKEND_ARCHITECTURE §6 Invite redemption, steps 3–4:
// "After authentication, revalidate the pending invite, its expiry/revocation, and the inviter's
// current authority. Create member access transactionally."
// "Existing active members do not receive a role change from redeeming a link. New members always
// start as members."
// "removed memberships are not reactivated by ordinary invite redemption; an admin explicitly
// restores access."

const pool = new pg.Pool({ connectionString: databaseUrl, max: 4 })
const db = drizzle(pool)
const run = Math.random().toString(36).slice(2, 8)
const u = (k: string) => `join-${k}-${run}`
const teamId = randomUUID()
const teamName = `Join ${run}`
// A second team, for a user who already belongs to the first (MULTI_TEAM §3, #462).
const teamB = { id: randomUUID(), name: `Join B ${run}`, admin: randomUUID() }
const m = { admin: randomUUID(), sharer: randomUUID(), demoted: randomUUID(), gone: randomUUID() }
const tok = (k: string) => `${k}-${run}-`.padEnd(43, 'x')
const ids: Record<string, string> = {}
const DAY = 86_400_000
const removed = { status: 'removed', removedAt: new Date() }

const me = (k: string) => ({ id: u(k), displayName: 'Player' })
const redeem = (k: string, inviteKey: string) =>
  redeemInvite(db, me(k), { token: tok(inviteKey) }).then((r) => joinResponseSchema.parse(r))
const rowsIn = (team: string, k: string) =>
  db
    .select({ role: membership.role, status: membership.status, name: membership.displayName })
    .from(membership)
    .where(and(eq(membership.teamId, team), eq(membership.userId, u(k))))
const rowsFor = (k: string) => rowsIn(teamId, k)

beforeAll(async () => {
  const users = ['admin', 'sharer', 'demoted', 'gone', 'removed', 'new1', 'new2', 'new3', 'new4']
  users.push('race', 'late', 'bad1', 'bad2', 'bad3', 'bad4', 'bad5', 'log', 'adminB', 'leftB')
  await db
    .insert(user)
    .values(users.map((k) => ({ id: u(k), name: 'Player', email: `${u(k)}@users.invalid` })))
  await db.insert(team).values([
    { id: teamId, name: teamName },
    { id: teamB.id, name: teamB.name },
  ])
  await db.insert(membership).values([
    { id: m.admin, teamId, userId: u('admin'), displayName: 'A', role: 'admin' },
    { id: m.sharer, teamId, userId: u('sharer'), displayName: 'S', role: 'team_sharer' },
    // Once a sharer; later demoted to member, or removed.
    { id: m.demoted, teamId, userId: u('demoted'), displayName: 'D' },
    { id: m.gone, teamId, userId: u('gone'), displayName: 'G', role: 'team_sharer', ...removed },
    { teamId, userId: u('removed'), displayName: 'R', ...removed },
    { teamId, userId: u('leftB'), displayName: 'L' },
    { id: teamB.admin, teamId: teamB.id, userId: u('adminB'), displayName: 'AB', role: 'admin' },
    { teamId: teamB.id, userId: u('leftB'), displayName: 'LB', ...removed },
  ])
  await db.insert(invite).values({
    teamId: teamB.id,
    creatorMembershipId: teamB.admin,
    tokenHash: hashInviteToken(tok('teamB')),
  })
  const rows = await db
    .insert(invite)
    .values(
      [
        { key: 'valid', creator: m.sharer, expiresAt: new Date(Date.now() + DAY) },
        { key: 'admin', creator: m.admin },
        { key: 'late', creator: m.sharer },
        { key: 'expired', creator: m.sharer, expiresAt: new Date(Date.now() - DAY) },
        { key: 'revoked', creator: m.sharer, revokedAt: new Date() },
        { key: 'demoted', creator: m.demoted },
        { key: 'gone', creator: m.gone },
      ].map(({ key, creator, ...rest }) => ({
        teamId,
        creatorMembershipId: creator,
        tokenHash: hashInviteToken(tok(key)),
        ...rest,
      })),
    )
    .returning({ id: invite.id, tokenHash: invite.tokenHash })
  for (const k of ['valid', 'late']) {
    ids[k] = rows.find((r) => r.tokenHash === hashInviteToken(tok(k)))!.id
  }
})

afterAll(async () => {
  for (const id of [teamId, teamB.id]) {
    await db.execute(sql`DELETE FROM invite WHERE team_id = ${id}`)
    await db.execute(sql`DELETE FROM membership WHERE team_id = ${id}`)
    await db.execute(sql`DELETE FROM team WHERE id = ${id}`)
  }
  await db.execute(sql`DELETE FROM "user" WHERE id LIKE ${`join-%-${run}`}`)
  await pool.end()
})

describe('redeemInvite', () => {
  it('a new user with a valid invite joins as a member, with the server-given name', async () => {
    expect(await redeem('new1', 'valid')).toEqual({ outcome: 'joined', teamId, teamName })
    expect(await rowsFor('new1')).toEqual([{ role: 'member', status: 'active', name: 'Player' }])
  })

  it('redeems from the join state (invite id) as well as a token', async () => {
    expect(await redeemInvite(db, me('new2'), { inviteId: ids.valid! })).toEqual({
      outcome: 'joined',
      teamId,
      teamName,
    })
  })

  it('an active member keeps their role, whatever link they redeem', async () => {
    for (const [k, role] of [
      ['sharer', 'team_sharer'],
      ['admin', 'admin'],
      ['new1', 'member'],
    ] as const) {
      for (const link of ['valid', 'admin']) {
        expect(await redeem(k, link)).toEqual({ outcome: 'already_member', teamId, teamName })
      }
      expect((await rowsFor(k))[0]?.role).toBe(role)
    }
  })

  it('a removed member gets access_removed and stays removed', async () => {
    expect(await redeem('removed', 'valid')).toEqual({ outcome: 'access_removed', teamName })
    expect(await rowsFor('removed')).toEqual([{ role: 'member', status: 'removed', name: 'R' }])
  })

  it.each([
    ['bad1', 'expired', 'expired'],
    ['bad2', 'revoked', 'revoked'],
    ['bad3', 'unknown', 'invalid'],
    ['bad4', 'demoted', 'revoked'],
    ['bad5', 'gone', 'revoked'],
  ])('%s: a(n) %s link → %s and creates nothing', async (k, link, outcome) => {
    expect(await redeem(k, link)).toEqual({ outcome })
    expect(await rowsFor(k)).toEqual([])
  })

  it('no join state, or a malformed id, is invalid', async () => {
    expect(await redeemInvite(db, me('bad1'), null)).toEqual({ outcome: 'invalid' })
    expect(await redeemInvite(db, me('bad1'), { inviteId: 'nope' })).toEqual({ outcome: 'invalid' })
    expect(await redeemInvite(db, me('bad1'), { inviteId: randomUUID() })).toEqual({
      outcome: 'invalid',
    })
    expect(await rowsFor('bad1')).toEqual([])
  })

  it('revalidates after sign-in: a link revoked after the handoff is refused', async () => {
    // The join state was issued for `late` while it was valid; then it was revoked.
    await db.update(invite).set({ revokedAt: new Date() }).where(eq(invite.id, ids.late!))
    expect(await redeemInvite(db, me('late'), { inviteId: ids.late! })).toEqual({
      outcome: 'revoked',
    })
    expect(await rowsFor('late')).toEqual([])
  })

  it('two concurrent redemptions by one user create exactly one membership', async () => {
    const results = await Promise.all([redeem('race', 'valid'), redeem('race', 'admin')])
    expect(results.map((r) => r.outcome).sort()).toEqual(['already_member', 'joined'])
    expect(await rowsFor('race')).toHaveLength(1)
  })

  it('never writes the raw token to a log line', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((l) =>
      vi.spyOn(console, l).mockImplementation(() => {}),
    )
    try {
      await redeem('log', 'valid')
      await redeem('log', 'revoked')
      const logged = spies.flatMap((s) => s.mock.calls.flat().map(String)).join('\n')
      expect(logged).not.toContain(tok('valid'))
      expect(logged).not.toContain(tok('revoked'))
    } finally {
      spies.forEach((s) => s.mockRestore())
    }
  })
})

describe('redeemInvite for a second team (MULTI_TEAM §3, #462)', () => {
  const joinB = (k: string) => redeem(k, 'teamB')

  it("an active member of team A joins team B as a member; the teamId is the invite's team", async () => {
    const before = await rowsFor('admin')
    expect(await joinB('admin')).toEqual({
      outcome: 'joined',
      teamId: teamB.id,
      teamName: teamB.name,
    })
    expect(await rowsIn(teamB.id, 'admin')).toEqual([
      { role: 'member', status: 'active', name: 'Player' },
    ])
    expect(await rowsFor('admin')).toEqual(before)
  })

  it('already active in team B: already_member with team B, no role or name change', async () => {
    expect(await joinB('admin')).toEqual({
      outcome: 'already_member',
      teamId: teamB.id,
      teamName: teamB.name,
    })
    expect(await joinB('adminB')).toEqual({
      outcome: 'already_member',
      teamId: teamB.id,
      teamName: teamB.name,
    })
    expect(await rowsIn(teamB.id, 'adminB')).toEqual([
      { role: 'admin', status: 'active', name: 'AB' },
    ])
  })

  it('removed from team B but active in team A: access_removed; nothing changes', async () => {
    expect(await joinB('leftB')).toEqual({ outcome: 'access_removed', teamName: teamB.name })
    expect(await rowsIn(teamB.id, 'leftB')).toEqual([
      { role: 'member', status: 'removed', name: 'LB' },
    ])
    expect(await rowsFor('leftB')).toEqual([{ role: 'member', status: 'active', name: 'L' }])
  })
})

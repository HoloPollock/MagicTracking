import { randomUUID } from 'node:crypto'
import { and, eq, ne, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, describe, expect, it } from 'vitest'
import { playersQuerySchema, reportFiltersSchema } from '../../../shared/contracts/reports'
import { ERASED } from '../../../shared/contracts/team'
import { EraseRefused, eraseMember, FORMER_MEMBER } from '../../../server/cli/erase-member'
import { user } from '../../../server/db/schema/auth'
import { match } from '../../../server/db/schema/matches'
import { invite, membership } from '../../../server/db/schema/team'
import { resolveMembership, type ResolvedMembership } from '../../../server/policies/membership'
import { redeemInvite } from '../../../server/services/access'
import { listMembers, updateMember } from '../../../server/services/members'
import { IDEMPOTENCY_TTL_MS, purgeExpired } from '../../../server/services/purge'
import { readPlayers, readSummary } from '../../../server/services/reports'
import { AppError } from '../../../server/utils/errors'
import { queued } from '../db/lock-waits'
import { databaseUrl } from '../db/test-database'

const pool = new pg.Pool({ connectionString: databaseUrl, max: 4 })
const db = drizzle(pool)
const teams: string[] = []
const users: string[] = []
type Role = ResolvedMembership['role']
type Member = ResolvedMembership & { userId: string }

const one = async <T>(q: ReturnType<typeof sql>) => (await db.execute(q)).rows[0] as T
const count = async (q: ReturnType<typeof sql>) => Number((await one<{ n: number }>(q)).n)

/** A user with a Google account and a session; returns its id. */
async function newUser(subject = randomUUID()) {
  const id = `erase-${randomUUID()}`
  users.push(id)
  await db.execute(
    sql`INSERT INTO "user" (id, name, email) VALUES (${id}, 'P', ${`${id}@hash.invalid`})`,
  )
  await db.execute(sql`INSERT INTO account (id, account_id, provider_id, user_id)
    VALUES (${randomUUID()}, ${subject}, 'google', ${id})`)
  await db.execute(sql`INSERT INTO session (id, expires_at, token, user_id)
    VALUES (${randomUUID()}, now() + interval '1 day', ${randomUUID()}, ${id})`)
  return id
}

async function newTeam() {
  const id = randomUUID()
  teams.push(id)
  await db.execute(sql`INSERT INTO team (id, name) VALUES (${id}, 'Erase test')`)
  return id
}

async function join(teamId: string, userId: string, role: Role, name: string): Promise<Member> {
  const membershipId = randomUUID()
  await db.execute(sql`INSERT INTO membership (id, team_id, user_id, display_name, role)
    VALUES (${membershipId}, ${teamId}, ${userId}, ${name}, ${role})`)
  return { membershipId, teamId, role, displayName: name, userId }
}

/** One deck for the member and one match-only result per outcome. */
async function play(m: Member, outcomes: ('W' | 'L' | 'D')[]) {
  const arch = randomUUID()
  const deckId = randomUUID()
  await db.execute(sql`INSERT INTO archetype (id, team_id, format, display_name, normalized_name, canonical_id)
    VALUES (${arch}, ${m.teamId}, 'modern', ${`Burn ${arch}`}, ${`burn ${arch}`}, ${arch})`)
  await db.execute(sql`INSERT INTO deck (id, team_id, owner_membership_id, name, format, archetype_id)
    VALUES (${deckId}, ${m.teamId}, ${m.membershipId}, 'Burn', 'modern', ${arch})`)
  for (const outcome of outcomes) {
    await db.insert(match).values({
      teamId: m.teamId,
      reporterMembershipId: m.membershipId,
      deckId,
      format: 'modern',
      ownArchetypeId: arch,
      opponentStatus: 'unknown',
      entryMode: 'match_only',
      outcome,
    })
  }
}

const prefer = (m: Member) =>
  db.execute(
    sql`INSERT INTO member_preference (membership_id, team_id) VALUES (${m.membershipId}, ${m.teamId})`,
  )
const preferences = (...ms: Member[]) =>
  count(sql`SELECT count(*)::int AS n FROM member_preference
    WHERE membership_id IN (${sql.join(
      ms.map((m) => sql`${m.membershipId}`),
      sql`, `,
    )})`)

const code = (p: Promise<unknown>) =>
  p.then(
    () => 'resolved',
    (e: unknown) =>
      e instanceof AppError
        ? [e.code, ...Object.values(e.fieldErrors ?? {}).map((f) => f[0]?.code)].join(':')
        : String(e),
  )

/** Everything the erasure must leave alone, as seen by an admin of the team. */
async function teamView(admin: Member) {
  const summary = await readSummary(db, admin, reportFiltersSchema.parse({ view: 'team' }))
  const players = await readPlayers(db, admin, playersQuerySchema.parse({}))
  return {
    totals: [summary.wins, summary.losses, summary.draws],
    players: players.rows.map((r) => [r.player.membershipId, r.summary.total]),
    matches: await count(sql`SELECT count(*)::int AS n FROM match WHERE team_id = ${admin.teamId}`),
    decks: await count(sql`SELECT count(*)::int AS n FROM deck WHERE team_id = ${admin.teamId}`),
  }
}

afterAll(async () => {
  for (const t of teams) {
    await db.execute(
      sql`DELETE FROM game WHERE match_id IN (SELECT id FROM match WHERE team_id = ${t})`,
    )
    await db.execute(sql`DELETE FROM idempotency_record WHERE actor_membership_id IN
      (SELECT id FROM membership WHERE team_id = ${t})`)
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
  }
  for (const u of users) await db.execute(sql`DELETE FROM "user" WHERE id = ${u}`)
  await pool.end()
})

describe('eraseMember', () => {
  it('deletes the sign-in, keeps history, and removes every membership of that user', async () => {
    const subject = randomUUID()
    const playerId = await newUser(subject)
    const t1 = await newTeam()
    const t2 = await newTeam()
    const admin = await join(t1, await newUser(), 'admin', 'Admin')
    await join(t2, await newUser(), 'admin', 'Other admin')
    const player = await join(t1, playerId, 'team_sharer', 'Real Name')
    const elsewhere = await join(t2, playerId, 'member', 'Real Name too')
    await play(player, ['W', 'W', 'L', 'D'])
    await play(admin, ['L'])
    const invite = randomUUID()
    await db.execute(sql`INSERT INTO invite (id, team_id, creator_membership_id, token_hash)
      VALUES (${invite}, ${t1}, ${player.membershipId}, ${randomUUID()})`)
    const before = await teamView(admin)

    const result = await eraseMember(db, player.membershipId)

    expect(result).toEqual({
      status: 'erased',
      membershipIds: [player.membershipId, elsewhere.membershipId].sort(),
      emptiedTeamIds: [],
      accounts: 1,
      sessions: 1,
    })
    expect(await count(sql`SELECT count(*)::int AS n FROM "user" WHERE id = ${playerId}`)).toBe(0)
    expect(
      await count(sql`SELECT count(*)::int AS n FROM account WHERE account_id = ${subject}`),
    ).toBe(0)
    expect(
      await count(sql`SELECT count(*)::int AS n FROM session WHERE user_id = ${playerId}`),
    ).toBe(0)
    for (const m of [player, elsewhere]) {
      expect(
        await one(sql`SELECT user_id, display_name, status, removed_at IS NOT NULL AS removed
          FROM membership WHERE id = ${m.membershipId}`),
      ).toEqual({ user_id: null, display_name: FORMER_MEMBER, status: 'removed', removed: true })
    }
    expect(
      await one(sql`SELECT revoked_at IS NOT NULL AS revoked FROM invite WHERE id = ${invite}`),
    ).toEqual({ revoked: true })
    // Same W–L–D, same per-player rows, same matches and decks.
    expect(await teamView(admin)).toEqual(before)
    expect(before.totals).toEqual([2, 2, 1])
    const roster = (await listMembers(db, admin)).members
    expect(roster.find((r) => r.membershipId === player.membershipId)).toMatchObject({
      displayName: FORMER_MEMBER,
      status: 'removed',
    })
    // The other members are untouched.
    expect(await code(resolveMembership(db, { id: admin.userId }, admin.teamId))).toBe('resolved')

    // An admin cannot restore an erased member: there is no sign-in left.
    expect(await code(updateMember(db, admin, player.membershipId, { status: 'active' }))).toBe(
      `validation_failed:${ERASED}`,
    )

    // Removing them again is a no-op that still works without a user.
    expect(await updateMember(db, admin, player.membershipId, { status: 'removed' })).toMatchObject(
      { status: 'removed', displayName: FORMER_MEMBER },
    )

    // Signing in again with the same Google account makes a new user with no membership.
    const again = `erase-${randomUUID()}`
    users.push(again)
    await db.execute(
      sql`INSERT INTO "user" (id, name, email) VALUES (${again}, 'P', ${`${again}@hash.invalid`})`,
    )
    await db.execute(sql`INSERT INTO account (id, account_id, provider_id, user_id)
      VALUES (${randomUUID()}, ${subject}, 'google', ${again})`)
    expect(await code(resolveMembership(db, { id: again }, admin.teamId))).toBe('not_found')
  })

  it("deletes the erased member's last-deck preference in every team, and nobody else's (#514)", async () => {
    const playerId = await newUser()
    const t1 = await newTeam()
    const t2 = await newTeam()
    const admin = await join(t1, await newUser(), 'admin', 'Admin')
    await join(t2, await newUser(), 'admin', 'Other admin')
    const player = await join(t1, playerId, 'member', 'Real Name')
    const elsewhere = await join(t2, playerId, 'member', 'Real Name too')
    for (const m of [admin, player, elsewhere]) await prefer(m)

    // Named by one membership; the other team's row goes too.
    expect(await eraseMember(db, player.membershipId)).toMatchObject({ status: 'erased' })
    expect(await preferences(player, elsewhere)).toBe(0)
    expect(await preferences(admin)).toBe(1)
  })

  it("the next purge deletes the erased member's retry records, and only old ones (#502)", async () => {
    const t = await newTeam()
    const admin = await join(t, await newUser(), 'admin', 'Admin')
    const gone = await join(t, await newUser(), 'member', 'Gone')
    const now = new Date()
    const record = (m: Member, createdAt: Date) =>
      db.execute(sql`INSERT INTO idempotency_record
        (actor_membership_id, operation, key, request_hash, response, created_at)
        VALUES (${m.membershipId}, 'create_match', ${randomUUID()}, 'hash',
          ${JSON.stringify({ notes: 'Synthetic note: beat Real Name' })}::jsonb, ${createdAt.toISOString()})`)
    const records = (m: Member) =>
      count(sql`SELECT count(*)::int AS n FROM idempotency_record
        WHERE actor_membership_id = ${m.membershipId}`)
    // Just past 24 hours for the erased member, just under for the other.
    await record(gone, new Date(now.getTime() - IDEMPOTENCY_TTL_MS - 1000))
    await record(admin, new Date(now.getTime() - IDEMPOTENCY_TTL_MS + 60_000))

    await eraseMember(db, gone.membershipId)
    // Erasure leaves the record to the daily purge (#380: the accepted path).
    expect(await records(gone)).toBe(1)
    await purgeExpired(db, now)

    expect(await records(gone)).toBe(0)
    expect(await records(admin)).toBe(1)
  })

  it('a second run changes nothing and says so', async () => {
    const t = await newTeam()
    await join(t, await newUser(), 'admin', 'Admin')
    const m = await join(t, await newUser(), 'member', 'Gone')
    await eraseMember(db, m.membershipId)
    const row = sql`SELECT display_name, status, removed_at, updated_at FROM membership WHERE id = ${m.membershipId}`
    const before = await one(row)
    expect(await eraseMember(db, m.membershipId)).toEqual({ status: 'already_erased' })
    expect(await one(row)).toEqual(before)
  })

  it('refuses, changing nothing, when other active members would be left with no admin', async () => {
    const t = await newTeam()
    const t2 = await newTeam()
    const userId = await newUser()
    const admin = await join(t, userId, 'admin', 'Only admin')
    await join(t, await newUser(), 'member', 'Teammate')
    const member = await join(t2, userId, 'member', 'Member elsewhere')
    await join(t2, await newUser(), 'admin', 'Admin elsewhere')
    // A team where the user is the only member stays unmarked when the erase is refused.
    const solo = await newTeam()
    await join(solo, userId, 'admin', 'Solo admin')
    await prefer(member)
    await expect(eraseMember(db, member.membershipId)).rejects.toThrow(
      `Refusing: membership ${admin.membershipId} is the last active admin of team ${t}, which has other active members. Make one of them admin first.`,
    )
    expect(await count(sql`SELECT count(*)::int AS n FROM "user" WHERE id = ${userId}`)).toBe(1)
    expect(
      await count(sql`SELECT count(*)::int AS n FROM membership
        WHERE user_id = ${userId} AND status = 'active' AND display_name <> ${FORMER_MEMBER}`),
    ).toBe(3)
    expect(
      await count(sql`SELECT count(*)::int AS n FROM team
        WHERE id IN (${t}, ${t2}, ${solo}) AND emptied_at IS NOT NULL`),
    ).toBe(0)
    expect(await preferences(member)).toBe(1)

    // With a second active admin it goes ahead, and the team isn't emptied.
    await join(t, await newUser(), 'admin', 'Second admin')
    expect(await eraseMember(db, admin.membershipId)).toMatchObject({
      status: 'erased',
      emptiedTeamIds: [solo],
    })
  })

  it('marks a team emptied when the user was its only active member, and keeps the team they created', async () => {
    const userId = await newUser()
    const solo = await newTeam()
    const shared = await newTeam()
    await db.execute(
      sql`UPDATE team SET created_by_user_id = ${userId} WHERE id IN (${solo}, ${shared})`,
    )
    const own = await join(solo, userId, 'admin', 'Solo admin')
    // A removed former member doesn't count as active.
    const gone = await join(solo, await newUser(), 'member', 'Gone')
    await db.execute(sql`UPDATE membership SET status = 'removed', removed_at = now()
      WHERE id = ${gone.membershipId}`)
    const there = await join(shared, userId, 'member', 'Member')
    await join(shared, await newUser(), 'admin', 'Admin')

    expect(await eraseMember(db, own.membershipId)).toMatchObject({
      status: 'erased',
      membershipIds: [own.membershipId, there.membershipId].sort(),
      emptiedTeamIds: [solo],
    })
    const teamRow = (id: string) =>
      one(
        sql`SELECT created_by_user_id, emptied_at IS NOT NULL AS emptied FROM team WHERE id = ${id}`,
      )
    expect(await teamRow(solo)).toEqual({ created_by_user_id: null, emptied: true })
    expect(await teamRow(shared)).toEqual({ created_by_user_id: null, emptied: false })
  })

  it('erases an already-removed admin even if no active admin is left', async () => {
    const t = await newTeam()
    const m = await join(t, await newUser(), 'admin', 'Removed admin')
    // Removal keeps the last-deck preference (#514), so a removed member is who still has one.
    await prefer(m)
    await db.execute(
      sql`UPDATE membership SET status = 'removed', removed_at = now() - interval '1 day' WHERE id = ${m.membershipId}`,
    )
    const { removed_at } = await one<{ removed_at: Date }>(
      sql`SELECT removed_at FROM membership WHERE id = ${m.membershipId}`,
    )
    expect((await eraseMember(db, m.membershipId)).status).toBe('erased')
    expect(await preferences(m)).toBe(0)
    // The original removal time is kept.
    expect(await one(sql`SELECT removed_at FROM membership WHERE id = ${m.membershipId}`)).toEqual({
      removed_at,
    })
  })

  it('rejects an id that is not a membership', async () => {
    await expect(eraseMember(db, 'not a uuid')).rejects.toBeInstanceOf(EraseRefused)
    await expect(eraseMember(db, 'not a uuid')).rejects.toThrow('not a membership id')
    await expect(eraseMember(db, randomUUID())).rejects.toThrow('No membership')
  })
})

describe('eraseMember at the same time as that person joins another team', () => {
  const erased = { userId: null, name: FORMER_MEMBER, status: 'removed', reported: true }

  async function race(first: 'erase' | 'join') {
    const [from, to, userId] = [await newTeam(), await newTeam(), await newUser()]
    const member = await join(from, userId, 'admin', 'Joiner')
    const host = await join(to, await newUser(), 'admin', 'Host')
    const link = { id: randomUUID(), teamId: to, creatorMembershipId: host.membershipId }
    await db.insert(invite).values({ ...link, tokenHash: link.id })

    let reported: string[] = []
    const erase = async () => {
      const result = await eraseMember(db, member.membershipId)
      if (result.status === 'erased') reported = result.membershipIds
      return result.status
    }
    const redeem = () =>
      redeemInvite(db, { id: userId, displayName: 'Joiner' }, { inviteId: link.id }).then(
        (r) => r.outcome,
        (e: { cause?: { constraint?: string } }) => `failed: ${e.cause?.constraint}`,
      )
    const [one, two] = first === 'erase' ? [erase, redeem] : [redeem, erase]
    const results = await queued(db, user, userId, one, two)
    const joined = async (teamId: string) => {
      const rows = await db
        .select({
          id: membership.id,
          userId: membership.userId,
          name: membership.displayName,
          status: membership.status,
        })
        .from(membership)
        .where(and(eq(membership.teamId, teamId), ne(membership.id, host.membershipId)))
      return rows.map(({ id, ...row }) => ({ ...row, reported: reported.includes(id) }))
    }
    return { results, oldTeam: await joined(from), newTeam: await joined(to) }
  }

  it('erase first: the join fails and adds no membership', async () => {
    expect(await race('erase')).toEqual({
      results: ['erased', 'failed: membership_user_id_user_id_fk'],
      oldTeam: [erased],
      newTeam: [],
    })
  })

  it('join first: the new membership is erased too', async () => {
    expect(await race('join')).toEqual({
      results: ['joined', 'erased'],
      oldTeam: [erased],
      newTeam: [erased],
    })
  })
})

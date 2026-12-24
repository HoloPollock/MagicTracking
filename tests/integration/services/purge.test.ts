import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  EMPTIED_TEAM_BATCH,
  EMPTIED_TEAM_RETENTION_MS,
  IDEMPOTENCY_TTL_MS,
  INVITE_RETENTION_MS,
  purgeExpired,
} from '../../../server/services/purge'
import { databaseUrl } from '../db/test-database'

// `now` is in 1990, so the purge can only reach rows this file dates before it: rows that other
// test files create in the shared database are all newer (keep test dates after 1990), and live ones have no expiry at all.
const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 })
const db = drizzle(pool)
const now = new Date('1990-06-01T00:00:00Z')
const at = (ms: number) => new Date(now.getTime() + ms)
const SECOND = 1000
const teamId = randomUUID()
const membershipId = randomUUID()
const userId = `purge-${randomUUID()}`
const verificationIds: string[] = []
const seededTeams: string[] = []
const seededUsers: string[] = []
const DAY = 24 * 60 * 60 * 1000

const exists = async (table: string, id: string) =>
  (await db.execute(sql`SELECT 1 FROM ${sql.identifier(table)} WHERE id = ${id}`)).rows.length === 1

async function retryRecord(createdAt: Date) {
  const id = randomUUID()
  await db.execute(sql`INSERT INTO idempotency_record
    (id, actor_membership_id, operation, key, request_hash, response, created_at)
    VALUES (${id}, ${membershipId}, 'create_match', ${randomUUID()}, 'h', '{}'::jsonb, ${createdAt})`)
  return id
}
async function sessionRow(expiresAt: Date) {
  const id = randomUUID()
  await db.execute(sql`INSERT INTO session (id, expires_at, token, user_id)
    VALUES (${id}, ${expiresAt}, ${randomUUID()}, ${userId})`)
  return id
}
async function verificationRow(expiresAt: Date) {
  const id = randomUUID()
  verificationIds.push(id)
  await db.execute(sql`INSERT INTO verification (id, identifier, value, expires_at)
    VALUES (${id}, ${`purge-${id}`}, 'v', ${expiresAt})`)
  return id
}
async function inviteRow(expiresAt: Date | null, revokedAt: Date | null) {
  const id = randomUUID()
  await db.execute(sql`INSERT INTO invite (id, team_id, creator_membership_id, token_hash, expires_at, revoked_at)
    VALUES (${id}, ${teamId}, ${membershipId}, ${randomUUID()}, ${expiresAt}, ${revokedAt})`)
  return id
}

beforeAll(async () => {
  await db.execute(sql`INSERT INTO team (id, name) VALUES (${teamId}, 'Purge test')`)
  await db.execute(
    sql`INSERT INTO "user" (id, name, email) VALUES (${userId}, 'P', ${`${userId}@users.invalid`})`,
  )
  await db.execute(sql`INSERT INTO membership (id, team_id, user_id, display_name, role)
    VALUES (${membershipId}, ${teamId}, ${userId}, 'Purge', 'admin')`)
})

afterAll(async () => {
  // Teams the emptied-team tests kept: make them due and let the purge remove them.
  if (seededTeams.length) {
    const ours = sql.join(
      seededTeams.map((id) => sql`${id}`),
      sql`, `,
    )
    await db.execute(sql`UPDATE membership SET status = 'removed', removed_at = ${now}
      WHERE team_id IN (${ours}) AND status = 'active'`)
    await db.execute(sql`UPDATE team SET emptied_at = '1980-01-01' WHERE id IN (${ours})`)
    while ((await purgeExpired(db, now)).emptiedTeams > 0);
  }
  for (const id of seededUsers) await db.execute(sql`DELETE FROM "user" WHERE id = ${id}`)
  await db.execute(sql`DELETE FROM idempotency_record WHERE actor_membership_id = ${membershipId}`)
  await db.execute(sql`DELETE FROM invite WHERE team_id = ${teamId}`)
  for (const id of verificationIds) await db.execute(sql`DELETE FROM verification WHERE id = ${id}`)
  await db.execute(sql`DELETE FROM membership WHERE id = ${membershipId}`)
  await db.execute(sql`DELETE FROM team WHERE id = ${teamId}`)
  await db.execute(sql`DELETE FROM "user" WHERE id = ${userId}`)
  await pool.end()
})

describe('purgeExpired', () => {
  it('deletes rows just past each threshold, keeps rows just inside it and live invites, and is idempotent', async () => {
    const gone = {
      retry: await retryRecord(at(-IDEMPOTENCY_TTL_MS - SECOND)),
      session: await sessionRow(at(-SECOND)),
      verification: await verificationRow(at(-SECOND)),
      expiredInvite: await inviteRow(at(-INVITE_RETENTION_MS - SECOND), null),
      revokedInvite: await inviteRow(null, at(-INVITE_RETENTION_MS - SECOND)),
    }
    const kept = {
      retry: await retryRecord(at(-IDEMPOTENCY_TTL_MS + SECOND)),
      session: await sessionRow(at(SECOND)),
      verification: await verificationRow(at(SECOND)),
      expiredInvite: await inviteRow(at(-INVITE_RETENTION_MS + SECOND), null),
      revokedInvite: await inviteRow(at(SECOND), at(-INVITE_RETENTION_MS + SECOND)),
      liveInvite: await inviteRow(null, null),
    }
    const table = (k: string) =>
      k === 'retry' ? 'idempotency_record' : k.endsWith('nvite') ? 'invite' : k

    // At least ours: a crashed earlier run on a reused TEST_DATABASE_URL may have left old rows.
    const first = await purgeExpired(db, now)
    expect(first.idempotencyRecords).toBeGreaterThanOrEqual(1)
    expect(first.sessions).toBeGreaterThanOrEqual(1)
    expect(first.verifications).toBeGreaterThanOrEqual(1)
    expect(first.invites).toBeGreaterThanOrEqual(2)
    for (const [k, id] of Object.entries(gone))
      expect([k, await exists(table(k), id)]).toEqual([k, false])
    for (const [k, id] of Object.entries(kept))
      expect([k, await exists(table(k), id)]).toEqual([k, true])

    expect(await purgeExpired(db, now)).toEqual({
      idempotencyRecords: 0,
      sessions: 0,
      verifications: 0,
      invites: 0,
      emptiedTeams: 0,
      emptiedTeamFailures: 0,
    })
  })
})

/** A team with one member and a row in every team-owned table; `emptiedAt` null = not emptied. */
async function teamWithData(emptiedAt: Date | null, memberStatus: 'active' | 'removed') {
  const [t, m, canonical, merged, d, played] = [1, 2, 3, 4, 5, 6].map(() => randomUUID())
  const u = `purge-${m}`
  seededTeams.push(t!)
  seededUsers.push(u)
  await db.execute(
    sql`INSERT INTO "user" (id, name, email) VALUES (${u}, 'P', ${`${u}@users.invalid`})`,
  )
  await db.execute(
    sql`INSERT INTO team (id, name, emptied_at) VALUES (${t}, 'Emptied', ${emptiedAt})`,
  )
  await db.execute(sql`INSERT INTO membership (id, team_id, user_id, display_name, role, status, removed_at)
    VALUES (${m}, ${t}, ${u}, 'M', 'admin', ${memberStatus}, ${memberStatus === 'removed' ? now : null})`)
  await db.execute(sql`INSERT INTO archetype (id, team_id, format, display_name, normalized_name, canonical_id)
    VALUES (${canonical}, ${t}, 'modern', 'A', 'a', ${canonical}), (${merged}, ${t}, 'modern', 'B', 'b', ${canonical})`)
  await db.execute(sql`INSERT INTO season (team_id, format, name, starts_on)
    VALUES (${t}, 'modern', 'S', '2027-01-04')`)
  await db.execute(sql`INSERT INTO deck (id, team_id, owner_membership_id, name, format, archetype_id)
    VALUES (${d}, ${t}, ${m}, 'D', 'modern', ${canonical})`)
  await db.execute(sql`INSERT INTO match (id, team_id, reporter_membership_id, deck_id, format,
    own_archetype_id, opponent_status, opponent_archetype_id, entry_mode, outcome)
    VALUES (${played}, ${t}, ${m}, ${d}, 'modern', ${canonical}, 'known', ${merged}, 'games', 'W')`)
  await db.execute(sql`INSERT INTO game (match_id, ordinal, result) VALUES (${played}, 1, 'W')`)
  await db.execute(sql`INSERT INTO invite (team_id, creator_membership_id, token_hash)
    VALUES (${t}, ${m}, ${randomUUID()})`)
  await db.execute(sql`INSERT INTO member_preference (membership_id, team_id, last_deck_id)
    VALUES (${m}, ${t}, ${d})`)
  await db.execute(sql`INSERT INTO idempotency_record (actor_membership_id, operation, key, request_hash, response)
    VALUES (${m}, 'create_match', ${randomUUID()}, 'h', '{}'::jsonb)`)
  await db.execute(sql`INSERT INTO feature_flag (key, scope, team_id, membership_id, enabled)
    VALUES ('multiTeam', 'team', ${t}, NULL, true), ('multiTeam', 'membership', NULL, ${m}, true)`)
  return { teamId: t!, userId: u }
}

/** Rows left in each table for a team (all zero once it is purged). */
async function rowsOf(teamId: string) {
  const { rows } = await db.execute(sql`SELECT
    (SELECT count(*) FROM team WHERE id = ${teamId})::int AS team,
    (SELECT count(*) FROM membership WHERE team_id = ${teamId})::int AS membership,
    (SELECT count(*) FROM archetype WHERE team_id = ${teamId})::int AS archetype,
    (SELECT count(*) FROM season WHERE team_id = ${teamId})::int AS season,
    (SELECT count(*) FROM deck WHERE team_id = ${teamId})::int AS deck,
    (SELECT count(*) FROM match WHERE team_id = ${teamId})::int AS match,
    (SELECT count(*) FROM game g JOIN match m ON m.id = g.match_id WHERE m.team_id = ${teamId})::int AS game,
    (SELECT count(*) FROM invite WHERE team_id = ${teamId})::int AS invite,
    (SELECT count(*) FROM member_preference WHERE team_id = ${teamId})::int AS preference,
    (SELECT count(*) FROM idempotency_record r JOIN membership m ON m.id = r.actor_membership_id
      WHERE m.team_id = ${teamId})::int AS retry,
    (SELECT count(*) FROM feature_flag f LEFT JOIN membership m ON m.id = f.membership_id
      WHERE f.team_id = ${teamId} OR m.team_id = ${teamId})::int AS flag`)
  return rows[0]!
}
const full = {
  team: 1,
  membership: 1,
  archetype: 2,
  season: 1,
  deck: 1,
  match: 1,
  game: 1,
  invite: 1,
  preference: 1,
  retry: 1,
  flag: 2,
}
const none = Object.fromEntries(Object.keys(full).map((k) => [k, 0]))
const userExists = async (id: string) =>
  (await db.execute(sql`SELECT 1 FROM "user" WHERE id = ${id}`)).rows.length === 1

describe('purgeExpired: emptied teams (MULTI_TEAM §5a, #461)', () => {
  const ago = (ms: number) => at(-EMPTIED_TEAM_RETENTION_MS - ms)

  it('deletes a team emptied over 30 days ago with all its rows; keeps the rest; safe to re-run', async () => {
    const due = await teamWithData(ago(DAY), 'removed')
    const recent = await teamWithData(ago(-DAY), 'removed')
    const back = await teamWithData(ago(DAY), 'active') // marked, but has an active member again
    const other = await teamWithData(null, 'active')

    const first = await purgeExpired(db, now)
    expect([first.emptiedTeams, first.emptiedTeamFailures]).toEqual([1, 0])
    expect(await rowsOf(due.teamId)).toEqual(none)
    for (const kept of [recent, back, other]) expect(await rowsOf(kept.teamId)).toEqual(full)
    for (const { userId } of [due, recent, back, other]) expect(await userExists(userId)).toBe(true)

    const second = await purgeExpired(db, now)
    expect([second.emptiedTeams, second.emptiedTeamFailures]).toEqual([0, 0])
    expect(await rowsOf(back.teamId)).toEqual(full)
  })

  it('a team whose delete fails is counted, and the other due teams are still deleted', async () => {
    const stuck = await teamWithData(ago(2 * DAY), 'removed')
    const due = await teamWithData(ago(DAY), 'removed')
    // The first (oldest) team's transaction does all its deletes, then fails before committing.
    const real = db.transaction.bind(db)
    const spy = vi.spyOn(db, 'transaction').mockImplementationOnce((work) =>
      real(async (tx) => {
        await work(tx)
        throw new Error('injected failure')
      }),
    )
    try {
      const run = await purgeExpired(db, now)
      expect([run.emptiedTeams, run.emptiedTeamFailures]).toEqual([1, 1])
      expect(await rowsOf(stuck.teamId)).toEqual(full) // rolled back
      expect(await rowsOf(due.teamId)).toEqual(none)
    } finally {
      spy.mockRestore()
    }
    expect((await purgeExpired(db, now)).emptiedTeams).toBe(1)
  })

  it('re-checks inside the transaction: a team that got an active member or was unmarked stays', async () => {
    const joined = await teamWithData(ago(2 * DAY), 'removed')
    const unmarked = await teamWithData(ago(DAY), 'removed')
    // Each change commits after the team was picked, before its transaction locks the row.
    const real = db.transaction.bind(db)
    const spy = vi
      .spyOn(db, 'transaction')
      .mockImplementationOnce(async (work) => {
        await db.execute(
          sql`INSERT INTO membership (team_id, display_name) VALUES (${joined.teamId}, 'N')`,
        )
        return real(work)
      })
      .mockImplementationOnce(async (work) => {
        await db.execute(sql`UPDATE team SET emptied_at = NULL WHERE id = ${unmarked.teamId}`)
        return real(work)
      })
    try {
      const run = await purgeExpired(db, now)
      expect([run.emptiedTeams, run.emptiedTeamFailures]).toEqual([0, 0])
      expect(await rowsOf(joined.teamId)).toEqual({ ...full, membership: 2 })
      expect(await rowsOf(unmarked.teamId)).toEqual(full)
    } finally {
      spy.mockRestore()
    }
  })

  it(`deletes at most ${EMPTIED_TEAM_BATCH} teams per run, oldest first`, async () => {
    const ids = Array.from({ length: EMPTIED_TEAM_BATCH + 1 }, () => randomUUID())
    seededTeams.push(...ids)
    for (const [i, id] of ids.entries())
      await db.execute(
        sql`INSERT INTO team (id, name, emptied_at) VALUES (${id}, 'E', ${ago((i + 1) * DAY)})`,
      )
    expect((await purgeExpired(db, now)).emptiedTeams).toBe(EMPTIED_TEAM_BATCH)
    expect((await rowsOf(ids[0]!)).team).toBe(1) // the most recently emptied waits for the next run
    expect((await purgeExpired(db, now)).emptiedTeams).toBe(1)
  })
})

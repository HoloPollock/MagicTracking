import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'
import {
  IDEMPOTENCY_TTL_MS,
  INVITE_RETENTION_MS,
  purgeExpired,
} from '../../../server/services/purge'

// `now` is in 1990, so the purge can only reach rows this file dates before it: rows that other
// test files create in the shared database are all newer (keep test dates after 1990), and live ones have no expiry at all.
const pool = new pg.Pool({ connectionString: inject('databaseUrl'), max: 2 })
const db = drizzle(pool)
const now = new Date('1990-06-01T00:00:00Z')
const at = (ms: number) => new Date(now.getTime() + ms)
const SECOND = 1000
const teamId = randomUUID()
const membershipId = randomUUID()
const userId = `purge-${randomUUID()}`
const verificationIds: string[] = []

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
    })
  })
})

import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { user } from '../../../server/db/schema/auth'
import { format, membership, team } from '../../../server/db/schema/team'
import { databaseUrl } from './test-database'

// Runs against the throwaway database after global-setup applied db/migrations.
const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 })
const db = drizzle(pool)

/** SQLSTATE of a pg error, directly or wrapped by drizzle in `cause`. */
async function sqlState(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (err) {
    const e = err as { code?: unknown; cause?: { code?: unknown } }
    return e.cause?.code ?? e.code
  }
  return 'no error'
}

/** `ON DELETE RESTRICT`: Postgres 18 reports 23001 (restrict_violation), earlier versions 23503 (#133). */
const RESTRICT_VIOLATION = ['23001', '23503']

// Synthetic identities only. Unique per run so the tests don't depend on each other.
const run = Math.random().toString(36).slice(2, 8)
let teamId = ''
const userId = `user-${run}`

beforeAll(async () => {
  await db.insert(user).values({ id: userId, name: 'Test Player', email: `${run}@example.test` })
  const [row] = await db
    .insert(team)
    .values({ name: `Team ${run}` })
    .returning({ id: team.id })
  teamId = row?.id ?? ''
  await db.insert(membership).values({ teamId, userId, displayName: 'Test Player' })
})

afterAll(async () => {
  await db.delete(membership).where(eq(membership.teamId, teamId))
  await db.delete(team).where(eq(team.id, teamId))
  await db.delete(user).where(eq(user.id, userId))
  await pool.end()
})

describe('identity and team migration', () => {
  it('seeds the three formats', async () => {
    const rows = await db.select().from(format).orderBy(format.key)
    expect(rows).toEqual(
      expect.arrayContaining([
        { key: 'modern', label: 'Modern' },
        { key: 'pioneer', label: 'Pioneer' },
        { key: 'standard', label: 'Standard' },
      ]),
    )
  })

  it('defaults a new membership to an active member', async () => {
    const [row] = await db.select().from(membership).where(eq(membership.teamId, teamId))
    expect(row).toMatchObject({ role: 'member', status: 'active', removedAt: null })
  })

  it('rejects a second membership for the same team and user (23505)', async () => {
    expect(
      await sqlState(db.insert(membership).values({ teamId, userId, displayName: 'Again' })),
    ).toBe('23505')
  })

  it.each([
    [{ role: 'owner' }],
    [{ status: 'banned' }],
    [{ status: 'removed' }], // removed without a removal time
    [{ removedAt: new Date() }], // removal time on an active member
  ])('rejects an invalid role/status combination %j (23514)', async (values) => {
    expect(
      await sqlState(db.update(membership).set(values).where(eq(membership.teamId, teamId))),
    ).toBe('23514')
  })

  it('accepts a removed member with a removal time, keeping the row', async () => {
    await db
      .update(membership)
      .set({ status: 'removed', removedAt: new Date() })
      .where(eq(membership.teamId, teamId))
    await db
      .update(membership)
      .set({ status: 'active', removedAt: null })
      .where(eq(membership.teamId, teamId))
  })

  it('restricts deleting a team that has a membership (23001 on Postgres 18, 23503 before)', async () => {
    expect(RESTRICT_VIOLATION).toContain(await sqlState(db.delete(team).where(eq(team.id, teamId))))
  })

  it('keeps the membership with a null user when its user is deleted (erasure, #261)', async () => {
    const gone = `user-gone-${run}`
    await db.insert(user).values({ id: gone, name: 'Gone', email: `gone-${run}@example.test` })
    const [m] = await db
      .insert(membership)
      .values({ teamId, userId: gone, displayName: 'Gone' })
      .returning({ id: membership.id })
    await db.delete(user).where(eq(user.id, gone))
    const { rows } = await db.execute(sql`SELECT user_id FROM membership WHERE id = ${m!.id}`)
    expect(rows).toEqual([{ user_id: null }])
  })

  it('removes sessions and accounts with their user, as Better Auth expects', async () => {
    const other = `user-b-${run}`
    await db.insert(user).values({ id: other, name: 'Other', email: `b-${run}@example.test` })
    await db.execute(
      sql`INSERT INTO session (id, expires_at, token, user_id) VALUES (${'s-' + run}, now(), ${'t-' + run}, ${other})`,
    )
    await db.execute(
      sql`INSERT INTO account (id, account_id, provider_id, user_id) VALUES (${'a-' + run}, ${'sub-b-' + run}, 'google', ${other})`,
    )
    await db.delete(user).where(eq(user.id, other))
    const { rows } = await db.execute<{ n: number }>(
      sql`SELECT (SELECT count(*) FROM session WHERE user_id = ${other}) + (SELECT count(*) FROM account WHERE user_id = ${other}) AS n`,
    )
    expect(Number(rows[0]?.n)).toBe(0)
  })

  it('allows one account per provider and provider subject (23505)', async () => {
    const insert = (id: string) =>
      db.execute(
        sql`INSERT INTO account (id, account_id, provider_id, user_id) VALUES (${id}, ${'sub-' + run}, 'discord', ${userId})`,
      )
    await insert(`acct-a-${run}`)
    expect(await sqlState(insert(`acct-b-${run}`))).toBe('23505')
    await db.execute(sql`DELETE FROM account WHERE user_id = ${userId}`)
  })
})

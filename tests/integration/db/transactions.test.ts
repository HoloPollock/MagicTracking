import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { databaseUrl } from './test-database'

// The production code path (pg + drizzle-orm/node-postgres) against the throwaway database.
const pool = new pg.Pool({ connectionString: databaseUrl, max: 4 })
const db = drizzle(pool)

/** SQLSTATE of a pg error, directly or wrapped by drizzle in `cause`. */
function sqlState(err: unknown): unknown {
  const e = err as { code?: unknown; cause?: { code?: unknown } }
  return e.cause?.code ?? e.code
}

async function names(): Promise<string[]> {
  const { rows } = await db.execute<{ name: string }>(
    sql`SELECT name FROM harness_items ORDER BY name`,
  )
  return rows.map((r) => r.name)
}

beforeAll(async () => {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS harness_items (name text PRIMARY KEY)`)
})
beforeEach(async () => {
  await db.execute(sql`TRUNCATE harness_items`)
})
afterAll(async () => {
  await db.execute(sql`DROP TABLE IF EXISTS harness_items`)
  await pool.end()
})

describe('test database harness', () => {
  it('commits a transaction', async () => {
    await db.transaction(async (tx) => {
      await tx.execute(sql`INSERT INTO harness_items VALUES ('a')`)
    })
    expect(await names()).toEqual(['a'])
  })

  it('rolls a transaction back when it throws', async () => {
    await expect(
      db.transaction(async (tx) => {
        await tx.execute(sql`INSERT INTO harness_items VALUES ('a')`)
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')
    expect(await names()).toEqual([])
  })

  it('surfaces a unique violation as SQLSTATE 23505 and rolls back', async () => {
    await db.execute(sql`INSERT INTO harness_items VALUES ('a')`)
    const err = await db
      .transaction(async (tx) => {
        await tx.execute(sql`INSERT INTO harness_items VALUES ('b')`)
        await tx.execute(sql`INSERT INTO harness_items VALUES ('a')`)
      })
      .catch((e: unknown) => e)
    expect(sqlState(err)).toBe('23505')
    expect(await names()).toEqual(['a'])
  })

  it('lets one of two concurrent inserts of the same key win; the other gets 23505', async () => {
    const a = await pool.connect()
    const b = await pool.connect()
    try {
      await a.query('BEGIN')
      await a.query(`INSERT INTO harness_items VALUES ('race')`)
      await b.query('BEGIN')
      // B blocks on A's uncommitted row until A commits.
      const bInsert = b.query(`INSERT INTO harness_items VALUES ('race')`).catch((e: unknown) => e)
      await a.query('COMMIT')
      expect(sqlState(await bInsert)).toBe('23505')
      await b.query('ROLLBACK')
    } finally {
      a.release()
      b.release()
    }
    expect(await names()).toEqual(['race'])
  })
})

import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { expect } from 'vitest'

/** How many queries in this test file's database are waiting for a lock. */
export async function lockWaits(db: NodePgDatabase) {
  const { rows } = await db.execute(sql`SELECT 1 FROM pg_stat_activity
    WHERE datname = current_database() AND wait_event_type = 'Lock'`)
  return rows.length
}

/** Resolves once exactly `n` queries are waiting for a lock. */
export const waitForLocks = (db: NodePgDatabase, n: number) =>
  expect.poll(() => lockWaits(db)).toBe(n)

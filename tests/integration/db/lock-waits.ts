import { eq, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { expect } from 'vitest'
import type { user } from '../../../server/db/schema/auth'
import type { archetype } from '../../../server/db/schema/catalog'
import type { membership } from '../../../server/db/schema/team'

/** How many queries in this test file's database are waiting for a lock. */
export async function lockWaits(db: NodePgDatabase) {
  const { rows } = await db.execute(sql`SELECT 1 FROM pg_stat_activity
    WHERE datname = current_database() AND wait_event_type = 'Lock'`)
  return rows.length
}

/** Resolves once exactly `n` queries are waiting for a lock. */
export const waitForLocks = (db: NodePgDatabase, n: number) =>
  expect.poll(() => lockWaits(db), { timeout: 4000 }).toBe(n)

/** Both wait for a lock while row `id` is held, then it is released; `first` is served first. */
export async function queued(
  db: NodePgDatabase,
  table: typeof membership | typeof archetype | typeof user,
  id: string,
  first: () => Promise<string>,
  second: () => Promise<string>,
) {
  let results: Promise<string[]> | undefined
  await db.transaction(async (tx) => {
    await tx.select().from(table).where(eq(table.id, id)).for('update')
    const one = first()
    await waitForLocks(db, 1)
    results = Promise.all([one, second()])
    await waitForLocks(db, 2)
  })
  return results
}

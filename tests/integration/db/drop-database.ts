import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'

/**
 * Drops a per-test database. A plain drop waits up to 5 s for sessions that are still closing
 * (FORCE first would kill them mid-close: an unhandled 57P01 in the test). Over Neon's pooler
 * the server sessions outlive the test's pool, so that drop fails with 55006; then FORCE (#346).
 */
export async function dropDatabase(db: NodePgDatabase, name: string): Promise<void> {
  try {
    await db.execute(sql.raw(`DROP DATABASE IF EXISTS ${name}`))
  } catch (e) {
    if ((e as { cause?: { code?: string } }).cause?.code !== '55006') throw e
    await db.execute(sql.raw(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`))
  }
}

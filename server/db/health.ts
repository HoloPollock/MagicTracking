import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { AppError } from '../utils/errors'

export type DatabaseHealth = {
  status: 'ok'
  /** Newest applied Drizzle migration: its hash and the journal time it was created. */
  migration: { id: string; createdAt: string } | null
}

/**
 * Proves the app reaches its migrated database (#111). Returns only the migration identity; any
 * failure becomes a generic `unavailable` (503) without the driver's message, host, or details.
 */
export async function readDatabaseHealth(db: NodePgDatabase): Promise<DatabaseHealth> {
  try {
    await db.execute(sql`select 1`)
    const { rows } = await db.execute<{ hash: string; created_at: string }>(
      sql`select hash, created_at from drizzle.__drizzle_migrations order by created_at desc limit 1`,
    )
    const latest = rows[0]
    return {
      status: 'ok',
      migration: latest
        ? { id: latest.hash, createdAt: new Date(Number(latest.created_at)).toISOString() }
        : null,
    }
  } catch (cause) {
    throw new AppError('unavailable', 'The database is not reachable.', { cause })
  }
}

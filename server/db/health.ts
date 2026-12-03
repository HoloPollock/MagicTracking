import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { AppError } from '../utils/errors'

export type DatabaseHealth = {
  status: 'ok'
  /** Newest applied Drizzle migration: its hash and the journal time it was created. */
  migration: { id: string; createdAt: string }
}

/** A health check answers quickly or reports unavailable; it never hangs on a stuck database. */
export const HEALTH_TIMEOUT_MS = 3000

const unavailable = (cause?: unknown) =>
  new AppError('unavailable', 'The database is not reachable.', { cause })

/**
 * Proves the app reaches its migrated database (#111). Returns only the migration identity. Any
 * failure, a timeout, or a database with no applied migrations becomes a generic `unavailable`
 * (503) without the driver's message, host, or details.
 */
export async function readDatabaseHealth(
  db: NodePgDatabase,
  timeoutMs = HEALTH_TIMEOUT_MS,
): Promise<DatabaseHealth> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`health check timed out after ${timeoutMs} ms`)),
      timeoutMs,
    )
  })
  try {
    const { rows } = await Promise.race([
      db.execute<{ hash: string; created_at: string }>(
        sql`select hash, created_at from drizzle.__drizzle_migrations order by created_at desc limit 1`,
      ),
      timeout,
    ])
    const latest = rows[0]
    // Reachable but never migrated is exactly what this check exists to catch.
    if (!latest) throw new Error('no applied migrations')
    return {
      status: 'ok',
      migration: { id: latest.hash, createdAt: new Date(Number(latest.created_at)).toISOString() },
    }
  } catch (cause) {
    throw unavailable(cause)
  } finally {
    clearTimeout(timer)
  }
}

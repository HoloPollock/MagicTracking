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

/** Postgres cancels the query itself before the response timeout, so its pool slot is freed. */
const STATEMENT_TIMEOUT_MS = 2500

type Reason = 'connect' | 'timeout' | 'no_migrations' | 'query'

/** A failure category for the server log only; never the driver message, host, or URL. */
function reasonFor(cause: unknown): Reason {
  if (cause instanceof Error && cause.message === 'no applied migrations') return 'no_migrations'
  const e = cause as { code?: string; cause?: { code?: string }; message?: string }
  const code = e.cause?.code ?? e.code
  if (code === '42P01' || code === '3F000') return 'no_migrations' // table or schema missing
  if (code === '57014' || code === '55P03' || /timed out|timeout/i.test(e.message ?? ''))
    return 'timeout' // statement or lock timeout, or ours
  if (code?.startsWith('08') || /ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ETIMEDOUT/.test(String(code)))
    return 'connect'
  return 'query'
}

/**
 * Proves the app reaches its migrated database (#111). Returns only the migration identity. Any
 * failure, a timeout, or a database with no applied migrations becomes a generic `unavailable`
 * (503); the category alone is logged.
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
    const rows = await Promise.race([
      db.transaction(async (tx) => {
        // Server-side limits: a slow or locked read is cancelled and its connection returned.
        await tx.execute(sql.raw(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`))
        await tx.execute(sql.raw(`SET LOCAL lock_timeout = ${STATEMENT_TIMEOUT_MS}`))
        const result = await tx.execute<{ hash: string; created_at: string }>(
          sql`select hash, created_at from drizzle.__drizzle_migrations order by created_at desc limit 1`,
        )
        return result.rows
      }),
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
    // eslint-disable-next-line no-console -- in tests/integration/log-redaction.test.ts
    console.warn(`[health/db] unavailable reason=${reasonFor(cause)}`)
    throw new AppError('unavailable', 'The database is not reachable.', { cause })
  } finally {
    clearTimeout(timer)
  }
}

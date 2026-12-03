import { defineHandler } from 'nitro/h3'
import { readDatabaseHealth } from '../../../db/health'
import { AppError } from '../../../utils/errors'

/**
 * GET /api/v1/health/db: unauthenticated on purpose (a health check for Ops and QA), so it returns
 * only `status` and the latest migration id and time.
 */
export default defineHandler(async () => {
  // Loaded lazily: the client module throws at import when DATABASE_URL is missing.
  const client = await import('../../../db/client').catch((cause: unknown) => {
    throw new AppError('unavailable', 'The database is not reachable.', { cause })
  })
  return readDatabaseHealth(client.db)
})

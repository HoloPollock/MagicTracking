import { defineHandler } from 'nitro/h3'
import { purgeExpired } from '../../../services/purge'
import { requireCronSecret } from '../../../utils/cron-auth'

/**
 * GET /api/v1/cron/purge-expired: deletes expired retry, session, sign-in, and invite rows
 * (#263). Scheduler only (`Authorization: Bearer <CRON_SECRET>`); responds with counts only.
 * GET, not POST, because Vercel's scheduler only sends GET; the secret is what protects it.
 */
export default defineHandler(async (event) => {
  requireCronSecret(event.req.headers.get('authorization'), process.env.CRON_SECRET)
  const { db } = await import('../../../db/client')
  return purgeExpired(db, new Date())
})

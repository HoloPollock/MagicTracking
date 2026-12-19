import { defineHandler } from 'nitro/h3'
import { purgeExpired } from '../../../services/purge'
import { requireCronSecret } from '../../../utils/cron-auth'

/**
 * GET /api/v1/cron/purge-expired: deletes expired retry, session, sign-in, and invite rows
 * (#263), then teams emptied over 30 days ago with all their data (#461). Scheduler only (`Authorization: Bearer <CRON_SECRET>`); responds with counts only.
 * GET, not POST, because Vercel's scheduler only sends GET; the secret is what protects it.
 */
export default defineHandler(async (event) => {
  requireCronSecret(event.req.headers.get('authorization'), process.env.CRON_SECRET)
  const { db } = await import('../../../db/client')
  const counts = await purgeExpired(db, new Date())
  // One line so Ops can see the schedule ran (#297): the request ID and counts only, no row data.
  // eslint-disable-next-line no-console -- in tests/integration/log-redaction.test.ts
  console.info(
    JSON.stringify({ msg: 'purge expired', requestId: event.context.requestId, ...counts }),
  )
  return counts
})

import { defineHandler } from 'nitro/h3'
import { getCurrentUser, isTestModeEnabled } from '../../auth'
import { resolveMembership } from '../../policies/membership'
import { requireFlag } from '../../services/flags'
import { noSuchRoute } from '../../utils/errors'

/**
 * Test-only route guarded by the `example` flag (#283), so tests can prove a flagged route is a
 * 404 when off. Only with AUTH_TEST_MODE=1 outside production; otherwise it does not exist (404).
 */
export default defineHandler(async (event) => {
  if (!isTestModeEnabled(process.env)) throw noSuchRoute()
  const user = await getCurrentUser(event.req)
  const { db } = await import('../../db/client')
  const viewer = await resolveMembership(db, user, null)
  await requireFlag(db, viewer, 'example')
  return { ok: true }
})

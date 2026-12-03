import { defineHandler } from 'nitro/h3'
import { getCurrentUser } from '../../auth'
import { resolveMembership } from '../../policies/membership'
import { readBootstrap } from '../../services/bootstrap'

/**
 * GET /api/v1/bootstrap: the signed-in member's startup view. No session → 401, no active
 * membership → 403 `access_removed`. `/api/**` route rules make it `private, no-store`.
 */
export default defineHandler(async (event) => {
  const user = await getCurrentUser(event.req)
  const { db } = await import('../../db/client')
  return readBootstrap(db, await resolveMembership(db, user))
})

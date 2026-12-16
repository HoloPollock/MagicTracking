import { defineHandler } from 'nitro/h3'
import { readBootstrap } from '../../../../services/bootstrap'
import { requireViewer } from '../../../../utils/viewer'

/**
 * GET /api/v1/teams/:teamId/bootstrap: the signed-in member's startup view. No session → 401, no active
 * membership → 403 `access_removed`. `/api/**` route rules make it `private, no-store`.
 */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  return readBootstrap(db, viewer)
})

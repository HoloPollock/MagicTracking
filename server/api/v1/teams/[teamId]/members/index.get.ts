import { defineHandler } from 'nitro/h3'
import { listMembers } from '../../../../../services/members'
import { requireViewer } from '../../../../../utils/viewer'

/** GET /api/v1/teams/:teamId/members: the roster, former members included, for any active member. */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  return listMembers(db, viewer)
})

import { defineHandler } from 'nitro/h3'
import { listInvites } from '../../../../services/invites'
import { requireViewer } from '../../../../utils/viewer'

/** GET /api/v1/teams/:teamId/invites: link metadata, never tokens; a team sharer sees only their own links. */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  return listInvites(db, viewer)
})

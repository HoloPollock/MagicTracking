import { defineHandler } from 'nitro/h3'
import { requireFlag } from '../../../../services/flags'
import { leaveTeam } from '../../../../services/teams'
import { requireViewer } from '../../../../utils/viewer'

/** DELETE /api/v1/teams/:teamId/me: leave the path team (204). 404 while `multiTeam` is off. */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  await requireFlag(db, viewer, 'multiTeam')
  await leaveTeam(db, viewer)
  return new Response(null, { status: 204 })
})

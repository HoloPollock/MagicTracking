import { defineHandler, getRouterParam } from 'nitro/h3'
import { deleteMatch } from '../../../../../services/matches'
import { requireViewer } from '../../../../../utils/viewer'

/** DELETE /api/v1/teams/:teamId/matches/:id: 204 for the reporter; 403 for a teammate's match (#173). */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  await deleteMatch(db, viewer, getRouterParam(event, 'id') ?? '')
  return new Response(null, { status: 204 })
})

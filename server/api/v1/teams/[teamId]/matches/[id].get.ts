import { defineHandler, getRouterParam } from 'nitro/h3'
import { getMatch } from '../../../../../services/match-list'
import { requireViewer } from '../../../../../utils/viewer'

/** GET /api/v1/teams/:teamId/matches/:id: one match in the viewer's team, or 404 (#173). */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  return getMatch(db, viewer, getRouterParam(event, 'id') ?? '')
})

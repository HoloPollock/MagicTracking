import { defineHandler, getRouterParam } from 'nitro/h3'
import { deleteSeasonRequestSchema } from '../../../../../../shared/contracts/seasons'
import { requireFlag } from '../../../../../services/flags'
import { deleteSeason } from '../../../../../services/seasons'
import { readJsonBody } from '../../../../../utils/validate'
import { requireViewer } from '../../../../../utils/viewer'

/** DELETE /api/v1/teams/:teamId/seasons/:id: an admin deletes a season at the current version; 204 (#647). */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  await requireFlag(db, viewer, 'seasons')
  const { version } = await readJsonBody(event, deleteSeasonRequestSchema)
  await deleteSeason(db, viewer, getRouterParam(event, 'id') ?? '', version)
  return new Response(null, { status: 204 })
})

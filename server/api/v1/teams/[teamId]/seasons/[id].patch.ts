import { defineHandler, getRouterParam } from 'nitro/h3'
import { editSeasonRequestSchema } from '../../../../../../shared/contracts/seasons'
import { requireFlag } from '../../../../../services/flags'
import { editSeason } from '../../../../../services/seasons'
import { readJsonBody } from '../../../../../utils/validate'
import { requireViewer } from '../../../../../utils/viewer'

/** PATCH /api/v1/teams/:teamId/seasons/:id: an admin's edit at the current version; stale version → 409 (#647). */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  await requireFlag(db, viewer, 'seasons')
  const input = await readJsonBody(event, editSeasonRequestSchema)
  return editSeason(db, viewer, getRouterParam(event, 'id') ?? '', input)
})

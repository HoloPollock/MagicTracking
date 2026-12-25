import { defineHandler } from 'nitro/h3'
import { createSeasonRequestSchema } from '../../../../../shared/contracts/seasons'
import { requireFlag } from '../../../../services/flags'
import { createSeason } from '../../../../services/seasons'
import { readJsonBody } from '../../../../utils/validate'
import { requireViewer } from '../../../../utils/viewer'

/** POST /api/v1/teams/:teamId/seasons: an admin adds a season; 201 (#647). */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  await requireFlag(db, viewer, 'seasons')
  const input = await readJsonBody(event, createSeasonRequestSchema)
  const created = await createSeason(db, viewer, input)
  event.res.status = 201
  return created
})

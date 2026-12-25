import { defineHandler } from 'nitro/h3'
import { requireFlag } from '../../../../services/flags'
import { listSeasons } from '../../../../services/seasons'
import { requireViewer } from '../../../../utils/viewer'

/** GET /api/v1/teams/:teamId/seasons: the team's timezone and seasons, for any member (#647). */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  await requireFlag(db, viewer, 'seasons')
  return listSeasons(db, viewer)
})

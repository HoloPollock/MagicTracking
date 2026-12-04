import { defineHandler } from 'nitro/h3'
import { matchupsQuerySchema, reportFiltersSchema } from '../../../../shared/contracts/reports'
import { readMatchups } from '../../../services/reports'
import { readQuery } from '../../../utils/validate'
import { requireViewer } from '../../../utils/viewer'

/** GET /api/v1/reports/matchups?groupBy=deck|ownArchetype|opponentArchetype&<report filters> */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  const { groupBy } = readQuery(event, matchupsQuerySchema)
  return readMatchups(db, viewer, readQuery(event, reportFiltersSchema), groupBy)
})

import { defineHandler } from 'nitro/h3'
import { reportFiltersSchema } from '../../../../shared/contracts/reports'
import { readSummary } from '../../../services/reports'
import { readQuery } from '../../../utils/validate'
import { requireViewer } from '../../../utils/viewer'

/** GET /api/v1/reports/summary?view=&player=&format=&deck=&ownArchetype=&opponentArchetype= */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  return readSummary(db, viewer, readQuery(event, reportFiltersSchema))
})

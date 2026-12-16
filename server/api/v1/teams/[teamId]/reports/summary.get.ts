import { defineHandler } from 'nitro/h3'
import {
  reportFiltersSchema,
  teammateGamesQuerySchema,
} from '../../../../../../shared/contracts/reports'
import { readSummary } from '../../../../../services/reports'
import { readQuery } from '../../../../../utils/validate'
import { requireViewer } from '../../../../../utils/viewer'

/** GET /api/v1/teams/:teamId/reports/summary?view=&player=&format=&deck=&ownArchetype=&opponentArchetype=&includeTeammateGames= */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  const { includeTeammateGames } = readQuery(event, teammateGamesQuerySchema)
  return readSummary(db, viewer, readQuery(event, reportFiltersSchema), includeTeammateGames)
})

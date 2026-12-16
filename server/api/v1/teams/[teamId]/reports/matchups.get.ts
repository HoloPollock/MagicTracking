import { defineHandler } from 'nitro/h3'
import {
  matchupsQuerySchema,
  reportFiltersSchema,
  teammateGamesQuerySchema,
} from '../../../../../../shared/contracts/reports'
import { readMatchups } from '../../../../../services/reports'
import { readQuery } from '../../../../../utils/validate'
import { requireViewer } from '../../../../../utils/viewer'

/** GET /api/v1/teams/:teamId/reports/matchups?groupBy=deck|ownArchetype|opponentArchetype&<report filters>&includeTeammateGames= */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  const { groupBy } = readQuery(event, matchupsQuerySchema)
  const { includeTeammateGames } = readQuery(event, teammateGamesQuerySchema)
  const filters = readQuery(event, reportFiltersSchema)
  return readMatchups(db, viewer, filters, groupBy, includeTeammateGames)
})

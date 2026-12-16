import { defineHandler } from 'nitro/h3'
import {
  playersQuerySchema,
  teammateGamesQuerySchema,
} from '../../../../../../shared/contracts/reports'
import { readPlayers } from '../../../../../services/reports'
import { readQuery } from '../../../../../utils/validate'
import { requireViewer } from '../../../../../utils/viewer'

/** GET /api/v1/teams/:teamId/reports/players?<report filters but view>&includeTeammateGames=: always the team view. */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  const { includeTeammateGames } = readQuery(event, teammateGamesQuerySchema)
  return readPlayers(db, viewer, readQuery(event, playersQuerySchema), includeTeammateGames)
})

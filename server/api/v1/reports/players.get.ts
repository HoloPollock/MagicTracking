import { defineHandler } from 'nitro/h3'
import { playersQuerySchema } from '../../../../shared/contracts/reports'
import { readPlayers } from '../../../services/reports'
import { readQuery } from '../../../utils/validate'
import { requireViewer } from '../../../utils/viewer'

/** GET /api/v1/reports/players?<report filters but view>: always the team view. */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  return readPlayers(db, viewer, readQuery(event, playersQuerySchema))
})

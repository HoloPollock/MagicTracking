import { defineHandler } from 'nitro/h3'
import { matchListPageSchema } from '../../../../../shared/contracts/matches'
import { reportFiltersSchema } from '../../../../../shared/contracts/reports'
import { listMatches } from '../../../../services/match-list'
import { readQuery } from '../../../../utils/validate'
import { requireViewer } from '../../../../utils/viewer'

/** GET /api/v1/teams/:teamId/matches?<report filters>&cursor=&limit=: newest first, keyset-paged (#141). */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  const page = readQuery(event, matchListPageSchema)
  return listMatches(db, viewer, readQuery(event, reportFiltersSchema), page)
})

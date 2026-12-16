import { defineHandler, getRouterParam } from 'nitro/h3'
import { editMatchRequestSchema } from '../../../../../../shared/contracts/matches'
import { editMatch } from '../../../../../services/matches'
import { readJsonBody } from '../../../../../utils/validate'
import { requireViewer } from '../../../../../utils/viewer'

/** PATCH /api/v1/teams/:teamId/matches/:id: the reporter's edit at the current version; stale version → 409. */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  const input = await readJsonBody(event, editMatchRequestSchema)
  return editMatch(db, viewer, getRouterParam(event, 'id') ?? '', input)
})

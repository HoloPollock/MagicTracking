import { defineHandler, getRouterParam } from 'nitro/h3'
import { updateMemberRequestSchema } from '../../../../../../shared/contracts/team'
import { updateMember } from '../../../../../services/members'
import { readJsonBody } from '../../../../../utils/validate'
import { requireViewer } from '../../../../../utils/viewer'

/** PATCH /api/v1/teams/:teamId/members/:id (admins): change a role, remove access, or restore it. */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  const input = await readJsonBody(event, updateMemberRequestSchema)
  return updateMember(db, viewer, getRouterParam(event, 'id') ?? '', input)
})

import { defineHandler } from 'nitro/h3'
import { createInviteRequestSchema } from '../../../../../shared/contracts/team'
import { createInvite } from '../../../../services/invites'
import { readJsonBody } from '../../../../utils/validate'
import { requireViewer } from '../../../../utils/viewer'

/** POST /api/v1/teams/:teamId/invites: 201 with the new link's raw token, shown once. Never log the response. */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  const input = await readJsonBody(event, createInviteRequestSchema)
  const created = await createInvite(db, viewer, input)
  event.res.status = 201
  return created
})

import { defineHandler, getRouterParam } from 'nitro/h3'
import { revokeInvite } from '../../../../../services/invites'
import { requireViewer } from '../../../../../utils/viewer'

/** DELETE /api/v1/teams/:teamId/invites/:id: revoke a link (204, idempotent). */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  await revokeInvite(db, viewer, getRouterParam(event, 'id') ?? '')
  return new Response(null, { status: 204 })
})

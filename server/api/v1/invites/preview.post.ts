import { defineHandler } from 'nitro/h3'
import { invitePreviewRequestSchema } from '../../../../shared/contracts/access'
import { previewInvite } from '../../../services/access'
import { readJsonBody } from '../../../utils/validate'

/**
 * POST /api/v1/invites/preview: what an invite link leads to, before sign-in. The token travels
 * in a small, bounded body and is never logged; rate limits are deploy-level (BACKEND §10).
 */
export default defineHandler(async (event) => {
  const { token } = await readJsonBody(event, invitePreviewRequestSchema, 1024)
  const { db } = await import('../../../db/client')
  return previewInvite(db, token)
})

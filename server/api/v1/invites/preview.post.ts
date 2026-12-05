import { defineHandler, setCookie } from 'nitro/h3'
import {
  JOIN_STATE_TTL_SECONDS,
  invitePreviewRequestSchema,
} from '../../../../shared/contracts/access'
import { lookupInvite } from '../../../services/access'
import {
  JOIN_STATE_COOKIE,
  joinStateCookieOptions,
  joinStateSecret,
  signJoinState,
} from '../../../utils/join-state'
import { readJsonBody } from '../../../utils/validate'

/**
 * POST /api/v1/invites/preview: what an invite link leads to, before sign-in. The token travels
 * in a small, bounded body and is never logged; rate limits are deploy-level (BACKEND §10).
 * A `valid` preview also sets the join-state cookie that `POST /join` redeems after OAuth (#203).
 */
export default defineHandler(async (event) => {
  const { token } = await readJsonBody(event, invitePreviewRequestSchema, 1024)
  const { db } = await import('../../../db/client')
  const found = await lookupInvite(db, token)
  if (found.status !== 'valid') return { status: found.status }
  setCookie(event, JOIN_STATE_COOKIE, signJoinState(found.inviteId, joinStateSecret()), {
    ...joinStateCookieOptions(),
    maxAge: JOIN_STATE_TTL_SECONDS,
  })
  return { status: 'valid', teamName: found.teamName }
})

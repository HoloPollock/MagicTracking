import { defineHandler, deleteCookie, getCookie } from 'nitro/h3'
import { joinRequestSchema } from '../../../shared/contracts/access'
import { getCurrentUser } from '../../auth'
import { redeemInvite } from '../../services/access'
import { AppError } from '../../utils/errors'
import {
  JOIN_STATE_COOKIE,
  joinStateCookieOptions,
  joinStateSecret,
  readJoinState,
} from '../../utils/join-state'
import { readJsonBody } from '../../utils/validate'

/**
 * POST /api/v1/join: redeem an invite after sign-in. A body token (already signed in) wins over
 * the join-state cookie set by the preview; the cookie is cleared after any outcome.
 */
export default defineHandler(async (event) => {
  const user = await getCurrentUser(event.req)
  if (!user) throw new AppError('unauthenticated', 'Sign in to continue.')
  const body = await readJsonBody(event, joinRequestSchema, 1024)
  const inviteId = readJoinState(getCookie(event, JOIN_STATE_COOKIE), joinStateSecret())
  const { db } = await import('../../db/client')
  const { token, displayName } = body
  const ref = token !== undefined ? { token } : inviteId ? { inviteId } : null
  const result = await redeemInvite(db, { id: user.id, displayName }, ref)
  // Only after an outcome: a server error keeps the pending invite for a retry.
  deleteCookie(event, JOIN_STATE_COOKIE, joinStateCookieOptions())
  return result
})

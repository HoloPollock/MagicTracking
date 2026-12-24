import { defineHandler } from 'nitro/h3'
import { getCurrentUser } from '../auth'
import { resolveMembership } from '../policies/membership'

const TEAM_PATH = /^\/api\/v1\/teams\/([^/]+)(?:\/|$)/

/**
 * Every `/api/v1/teams/:teamId/…` request resolves the caller's membership in that team before
 * its handler runs (and before body validation): 401, then 404 for a team that isn't theirs, 403
 * for their removed membership (MULTI_TEAM §2, §7). Handlers get the result from `requireViewer`;
 * POST /matches reads it again, inside its transaction.
 */
export default defineHandler(async (event) => {
  const teamId = TEAM_PATH.exec(event.url.pathname)?.[1]
  if (teamId === undefined) return
  const user = await getCurrentUser(event.req)
  const { db } = await import('../db/client')
  event.context.viewer = await resolveMembership(db, user, teamId)
})

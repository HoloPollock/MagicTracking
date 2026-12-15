import { defineHandler } from 'nitro/h3'
import { getCurrentUser } from '../auth'
import { resolveMembership } from '../policies/membership'

const TEAM_PATH = /^\/api\/v1\/teams\/([^/]+)(?:\/|$)/

/**
 * Every `/api/v1/teams/:teamId/…` request resolves the caller's membership in that team before
 * its handler runs (and before body validation): 401, then 404 for a team that isn't theirs, 403
 * for their removed membership (MULTI_TEAM §2, §7).
 *
 * shortcut: handlers resolve the viewer again (one more indexed read; POST /matches must anyway,
 * inside its transaction); pass it through `event.context` if that read ever shows up in latency.
 */
export default defineHandler(async (event) => {
  const teamId = TEAM_PATH.exec(event.url.pathname)?.[1]
  if (teamId === undefined) return
  const user = await getCurrentUser(event.req)
  const { db } = await import('../db/client')
  await resolveMembership(db, user, teamId)
})

import { getRouterParam, type H3Event } from 'nitro/h3'
import { getCurrentUser } from '../auth'
import { resolveMembership } from '../policies/membership'

/** The `:teamId` of a `/api/v1/teams/:teamId/…` route; '' (no team: `not_found`) elsewhere. */
export const pathTeamId = (event: H3Event) => getRouterParam(event, 'teamId') ?? ''

/**
 * The signed-in member and the database, for a team-scoped route: 401 without a session, then
 * the membership in the path's team (see `resolveMembership`), read from the database each time.
 */
export async function requireViewer(event: H3Event) {
  const user = await getCurrentUser(event.req)
  const { db } = await import('../db/client')
  return { db, viewer: await resolveMembership(db, user, pathTeamId(event)) }
}

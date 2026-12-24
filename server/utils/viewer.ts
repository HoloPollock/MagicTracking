import { getRouterParam, type H3Event } from 'nitro/h3'
import type { ResolvedMembership } from '../policies/membership'

/** The `:teamId` of a `/api/v1/teams/:teamId/…` route; '' (no team: `not_found`) elsewhere. */
export const pathTeamId = (event: H3Event) => getRouterParam(event, 'teamId') ?? ''

/**
 * The signed-in member and the database, for a team-scoped route. `team-path-middleware.ts` has
 * already read the membership for this request; without it, this throws rather than let anyone in.
 */
export async function requireViewer(event: H3Event) {
  const viewer = event.context.viewer as ResolvedMembership | undefined
  if (!viewer) throw new Error('No viewer: the team-path middleware did not run')
  const { db } = await import('../db/client')
  return { db, viewer }
}

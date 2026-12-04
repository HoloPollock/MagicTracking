import type { H3Event } from 'nitro/h3'
import { getCurrentUser } from '../auth'
import { resolveMembership } from '../policies/membership'

/**
 * The signed-in member and the database, for a team-scoped route: 401 without a session, 403
 * `access_removed` without an active membership (read from the database on every request).
 */
export async function requireViewer(event: H3Event) {
  const user = await getCurrentUser(event.req)
  const { db } = await import('../db/client')
  return { db, viewer: await resolveMembership(db, user) }
}

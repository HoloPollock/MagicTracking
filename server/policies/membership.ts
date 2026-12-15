import { and, eq } from 'drizzle-orm'
import { isPathId } from '../../shared/contracts/common'
import { membership } from '../db/schema/team'
import type { Db } from '../db/types'
import { AppError } from '../utils/errors'
import type { Role } from './permissions'

export type ResolvedMembership = {
  membershipId: string
  teamId: string
  role: Role
  displayName: string
}

const columns = {
  membershipId: membership.id,
  teamId: membership.teamId,
  role: membership.role,
  displayName: membership.displayName,
  status: membership.status,
}

/**
 * The caller's membership in the team named by the path (`/api/v1/teams/:teamId/…`), read from
 * the database on every request (BACKEND §6), so a role change or removal applies immediately.
 * No team the caller belongs to, or no such team: `not_found`, the same for both, so the API is
 * no team-existence oracle. Their own removed membership there: `access_removed`.
 *
 * `teamId` null is an old unprefixed route (removed in MULTI_TEAM §9 step 7): it serves a caller
 * with exactly one active membership and refuses with `team_required` when there are several,
 * so the server never picks a team (MULTI_TEAM §2).
 */
export async function resolveMembership(
  db: Db,
  user: { id: string } | null,
  teamId: string | null,
): Promise<ResolvedMembership> {
  if (!user) throw new AppError('unauthenticated', 'Sign in to continue.')
  if (teamId !== null) {
    const noTeam = new AppError('not_found', 'We can’t find that team.')
    if (!isPathId(teamId)) throw noTeam
    const [row] = await db
      .select(columns)
      .from(membership)
      .where(and(eq(membership.userId, user.id), eq(membership.teamId, teamId)))
    if (!row) throw noTeam
    return active(row)
  }
  const rows = await db
    .select(columns)
    .from(membership)
    .where(and(eq(membership.userId, user.id), eq(membership.status, 'active')))
    .limit(2)
  if (rows.length > 1) {
    throw new AppError('team_required', 'You belong to several teams. Choose a team first.')
  }
  return active(rows[0])
}

function active(row: { [K in keyof typeof columns]: string } | undefined): ResolvedMembership {
  if (!row || row.status !== 'active') {
    throw new AppError('access_removed', 'You do not have access to this team.')
  }
  // The column's CHECK constraint guarantees one of the three roles.
  const { membershipId, teamId, role, displayName } = row
  return { membershipId, teamId, role: role as Role, displayName }
}

import { and, asc, eq, inArray } from 'drizzle-orm'
import { isPathId } from '../../shared/contracts/common'
import { membership, team } from '../db/schema/team'
import type { Db, Tx } from '../db/types'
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
 * no team-existence oracle. Their own removed membership there: `access_removed`. There is no
 * fallback without a path team: the server never picks a team (MULTI_TEAM §2).
 */
export async function resolveMembership(
  db: Db,
  user: { id: string } | null,
  teamId: string,
): Promise<ResolvedMembership> {
  if (!user) throw new AppError('unauthenticated', 'Sign in to continue.')
  const noTeam = new AppError('not_found', 'We can’t find that team.')
  if (!isPathId(teamId)) throw noTeam
  const [row] = await db
    .select(columns)
    .from(membership)
    .where(and(eq(membership.userId, user.id), eq(membership.teamId, teamId)))
  if (!row) throw noTeam
  return active(row)
}

/**
 * Keeps the team from being emptied or deleted until the write commits. Take it before locking a
 * membership or claiming a unique name, if the write then inserts a row that references the team or
 * can wait for one that does: `leaveTeam` locks the team first, so the two could deadlock.
 */
export const lockTeam = (
  tx: Tx,
  teamId: string,
  strength: 'key share' | 'no key update' = 'key share',
) => tx.select({ id: team.id }).from(team).where(eq(team.id, teamId)).for(strength)

/**
 * The caller's membership as it is now, locked until the write commits: they may have lost the role
 * since the request started. `lockTeam` says when to lock the team before this. A write that locks
 * a teammate too names them here: both are locked in id order, as `updateMember` does.
 */
export async function recheckMembership(
  tx: Tx,
  viewer: ResolvedMembership,
  teammateId?: string,
): Promise<ResolvedMembership> {
  const ids = [viewer.membershipId]
  if (teammateId !== undefined && isPathId(teammateId)) ids.push(teammateId)
  const rows = await tx
    .select(columns)
    .from(membership)
    .where(and(inArray(membership.id, ids), eq(membership.teamId, viewer.teamId)))
    .orderBy(asc(membership.id))
    .for('share')
  const row = rows.find((r) => r.membershipId === viewer.membershipId)
  if (!row) throw accessRemoved()
  return active(row)
}

const accessRemoved = () => new AppError('access_removed', 'You do not have access to this team.')

function active(row: { [K in keyof typeof columns]: string }): ResolvedMembership {
  if (row.status !== 'active') throw accessRemoved()
  // The column's CHECK constraint guarantees one of the three roles.
  const { membershipId, teamId, role, displayName } = row
  return { membershipId, teamId, role: role as Role, displayName }
}

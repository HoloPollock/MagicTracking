import { and, asc, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { membership } from '../db/schema/team'
import { AppError } from '../utils/errors'
import type { Role } from './permissions'

export type ResolvedMembership = {
  membershipId: string
  teamId: string
  role: Role
  displayName: string
}

/**
 * The caller's current active membership, read from the database on every request (BACKEND §6),
 * so a role change or removal applies immediately. Signing in alone never grants team access.
 * In P0 a user belongs to at most one team.
 */
export async function resolveMembership(
  db: NodePgDatabase,
  user: { id: string } | null,
): Promise<ResolvedMembership> {
  if (!user) throw new AppError('unauthenticated', 'Sign in to continue.')
  const [row] = await db
    .select({
      membershipId: membership.id,
      teamId: membership.teamId,
      role: membership.role,
      displayName: membership.displayName,
    })
    .from(membership)
    .where(and(eq(membership.userId, user.id), eq(membership.status, 'active')))
    .orderBy(asc(membership.createdAt))
    .limit(1)
  if (!row) throw new AppError('access_removed', 'You do not have access to this team.')
  // The column's CHECK constraint guarantees one of the three roles.
  return { ...row, role: row.role as Role }
}

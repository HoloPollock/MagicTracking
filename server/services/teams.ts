import { and, asc, count, desc, eq, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { LAST_ADMIN } from '../../shared/contracts/team'
import {
  CREATED_TEAMS_MAX,
  type CreateTeamRequest,
  type TeamSummary,
  type TeamsResponse,
} from '../../shared/contracts/teams'
import { user } from '../db/schema/auth'
import { membership, team } from '../db/schema/team'
import type { ResolvedMembership } from '../policies/membership'
import { canChangeAdmin, type Role } from '../policies/permissions'
import { AppError, fieldError } from '../utils/errors'
import { readFlags } from './flags'
import { revokeInvitesBy } from './members'

/**
 * `GET /teams`: the caller's active memberships, oldest first, the global flags, and with none
 * active, the team of their most recently created membership (#477).
 */
export async function listTeams(db: NodePgDatabase, userId: string): Promise<TeamsResponse> {
  const rows = await db
    .select({
      teamId: team.id,
      name: team.name,
      role: membership.role,
      displayName: membership.displayName,
    })
    .from(membership)
    .innerJoin(team, eq(team.id, membership.teamId))
    .where(and(eq(membership.userId, userId), eq(membership.status, 'active')))
    .orderBy(asc(membership.createdAt), asc(team.id))
  return {
    // The column's CHECK constraint guarantees one of the three roles.
    teams: rows.map((r) => ({ ...r, role: r.role as Role })),
    flags: await readFlags(db, null),
    removedFrom: rows.length === 0 ? await removedFrom(db, userId) : null,
  }
}

/** Only called with no active membership, so the latest one is the team they were removed from. */
async function removedFrom(db: NodePgDatabase, userId: string) {
  const [row] = await db
    .select({ teamName: team.name })
    .from(membership)
    .innerJoin(team, eq(team.id, membership.teamId))
    .where(eq(membership.userId, userId))
    .orderBy(desc(membership.createdAt))
    .limit(1)
  return row ?? null
}

/**
 * `POST /teams` (MULTI_TEAM §1). The `user` row lock serializes one user's creates, so concurrent
 * requests can't pass the cap together. Only created teams the caller is still active in count.
 */
export function createTeam(
  db: NodePgDatabase,
  userId: string,
  input: CreateTeamRequest,
): Promise<TeamSummary> {
  return db.transaction(async (tx) => {
    const [me] = await tx
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, userId))
      .for('update')
    if (!me) throw new AppError('unauthenticated', 'Sign in to continue.')
    const [{ created } = { created: 0 }] = await tx
      .select({ created: count() })
      .from(team)
      .innerJoin(membership, and(eq(membership.teamId, team.id), eq(membership.userId, userId)))
      .where(and(eq(team.createdByUserId, userId), eq(membership.status, 'active')))
    if (created >= CREATED_TEAMS_MAX) {
      throw new AppError(
        'team_limit_reached',
        `You can create up to ${CREATED_TEAMS_MAX} teams. Leave one of them to create another.`,
      )
    }
    const [row] = await tx
      .insert(team)
      .values({ name: input.name, createdByUserId: userId })
      .returning({ id: team.id, name: team.name })
    if (!row) throw new Error('team insert returned no row')
    await tx
      .insert(membership)
      .values({ teamId: row.id, userId, displayName: input.displayName, role: 'admin' })
    return { teamId: row.id, name: row.name, role: 'admin', displayName: input.displayName }
  })
}

/**
 * `DELETE /teams/:teamId/me` (MULTI_TEAM §4): the caller removes their own membership, as an admin
 * removal would, but keeps their sessions. Locks the team row, then its active memberships in id
 * order, like `erase-member` (§5a), so the two can't deadlock (erase-member locks the user row
 * before both; leaving needs no user lock). The sole active member may leave, and the team is then
 * marked `emptied_at` for the purge. A join racing the leave can leave a stale `emptied_at`, which
 * is harmless: the purge re-checks for active members.
 */
export function leaveTeam(db: NodePgDatabase, viewer: ResolvedMembership): Promise<void> {
  return db.transaction(async (tx) => {
    await tx.select({ id: team.id }).from(team).where(eq(team.id, viewer.teamId)).for('update')
    const active = await tx
      .select({ id: membership.id, role: membership.role })
      .from(membership)
      .where(and(eq(membership.teamId, viewer.teamId), eq(membership.status, 'active')))
      .orderBy(asc(membership.id))
      .for('update')
    const me = active.find((r) => r.id === viewer.membershipId)
    // Removed by an admin since the request resolved the viewer.
    if (!me) throw new AppError('access_removed', 'You do not have access to this team.')
    const othersRemain = active.length > 1
    const admins = active.filter((r) => r.role === 'admin').map((r) => r.id)
    if (
      othersRemain &&
      !canChangeAdmin({ membershipId: me.id, role: me.role as Role }, 'remove', admins)
    ) {
      throw fieldError('body', LAST_ADMIN, 'Make someone else an admin before you leave.')
    }
    await tx
      .update(membership)
      .set({ status: 'removed', removedAt: sql`now()`, updatedAt: sql`now()` })
      .where(eq(membership.id, me.id))
    await revokeInvitesBy(tx, me.id)
    if (!othersRemain) {
      await tx
        .update(team)
        .set({ emptiedAt: sql`now()` })
        .where(eq(team.id, viewer.teamId))
    }
  })
}

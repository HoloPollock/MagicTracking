import { and, asc, count, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import {
  CREATED_TEAMS_MAX,
  type CreateTeamRequest,
  type TeamSummary,
  type TeamsResponse,
} from '../../shared/contracts/teams'
import { user } from '../db/schema/auth'
import { membership, team } from '../db/schema/team'
import type { Role } from '../policies/permissions'
import { AppError } from '../utils/errors'
import { readFlags } from './flags'

/** `GET /teams`: the caller's active memberships, oldest first, and the global flags. */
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
  }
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

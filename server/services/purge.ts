import { and, asc, eq, inArray, lt, ne, notExists, or, type SQLWrapper } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { session, verification } from '../db/schema/auth'
import { archetype, deck, memberPreference } from '../db/schema/catalog'
import { featureFlag } from '../db/schema/flags'
import { idempotencyRecord, match } from '../db/schema/matches'
import { season } from '../db/schema/seasons'
import { invite, membership, team } from '../db/schema/team'

const HOUR = 60 * 60 * 1000
/** Retry records are kept 24 hours (#108 item 1); a retry after that is a new request. */
export const IDEMPOTENCY_TTL_MS = 24 * HOUR
/** Expired or revoked invites are kept 30 days (#108 item 2); unexpired, unrevoked ones stay. */
export const INVITE_RETENTION_MS = 30 * 24 * HOUR
/** A team with no active member is deleted 30 days after it emptied (MULTI_TEAM §5a). */
export const EMPTIED_TEAM_RETENTION_MS = 30 * 24 * HOUR
/** Teams deleted per run, so one run stays short; the rest go on later days. */
export const EMPTIED_TEAM_BATCH = 20

export type PurgeCounts = {
  idempotencyRecords: number
  sessions: number
  verifications: number
  invites: number
  emptiedTeams: number
  emptiedTeamFailures: number
}

/** Deletes data we no longer need (#263). Each delete is independent and safe to re-run. */
export async function purgeExpired(db: NodePgDatabase, now: Date): Promise<PurgeCounts> {
  const retryCutoff = new Date(now.getTime() - IDEMPOTENCY_TTL_MS)
  const inviteCutoff = new Date(now.getTime() - INVITE_RETENTION_MS)
  const idempotencyRecords = await db
    .delete(idempotencyRecord)
    .where(lt(idempotencyRecord.createdAt, retryCutoff))
    .returning({ id: idempotencyRecord.id })
  const sessions = await db
    .delete(session)
    .where(lt(session.expiresAt, now))
    .returning({ id: session.id })
  const verifications = await db
    .delete(verification)
    .where(lt(verification.expiresAt, now))
    .returning({ id: verification.id })
  // A null expiry or revocation never compares as older, so a live link is never deleted.
  const invites = await db
    .delete(invite)
    .where(or(lt(invite.expiresAt, inviteCutoff), lt(invite.revokedAt, inviteCutoff)))
    .returning({ id: invite.id })
  return {
    idempotencyRecords: idempotencyRecords.length,
    sessions: sessions.length,
    verifications: verifications.length,
    invites: invites.length,
    // Last, so a failing team never stops the steps above.
    ...(await purgeEmptiedTeams(db, new Date(now.getTime() - EMPTIED_TEAM_RETENTION_MS))),
  }
}

const activeMemberOf = (db: NodePgDatabase, teamId: SQLWrapper | string) =>
  db
    .select({ id: membership.id })
    .from(membership)
    .where(and(eq(membership.teamId, teamId), eq(membership.status, 'active')))

/** Up to a batch of teams emptied before `cutoff`, one transaction each; a failure is counted. */
async function purgeEmptiedTeams(db: NodePgDatabase, cutoff: Date) {
  const due = await db
    .select({ id: team.id })
    .from(team)
    .where(and(lt(team.emptiedAt, cutoff), notExists(activeMemberOf(db, team.id))))
    .orderBy(asc(team.emptiedAt), asc(team.id))
    .limit(EMPTIED_TEAM_BATCH)
  let emptiedTeams = 0
  let emptiedTeamFailures = 0
  for (const { id } of due) {
    try {
      if (await deleteEmptiedTeam(db, id, cutoff)) emptiedTeams++
    } catch {
      // Counted only: the error can carry row data (LEARNINGS, #244).
      emptiedTeamFailures++
    }
  }
  return { emptiedTeams, emptiedTeamFailures }
}

/** Deletes the team and everything in it, in dependency order; false if it is no longer due. */
function deleteEmptiedTeam(db: NodePgDatabase, teamId: string, cutoff: Date): Promise<boolean> {
  return db.transaction(async (tx) => {
    // The lock blocks a new membership (its FK check waits on the row) until we commit.
    const [locked] = await tx
      .select({ id: team.id })
      .from(team)
      .where(and(eq(team.id, teamId), lt(team.emptiedAt, cutoff)))
      .for('update')
    if (!locked || (await activeMemberOf(tx, teamId).limit(1)).length > 0) return false
    const members = tx
      .select({ id: membership.id })
      .from(membership)
      .where(eq(membership.teamId, teamId))
    await tx.delete(idempotencyRecord).where(inArray(idempotencyRecord.actorMembershipId, members))
    await tx.delete(memberPreference).where(eq(memberPreference.teamId, teamId))
    await tx.delete(match).where(eq(match.teamId, teamId)) // games cascade
    await tx.delete(deck).where(eq(deck.teamId, teamId))
    // RESTRICT is checked per row, so merged rows go before the canonical rows they point to.
    await tx
      .delete(archetype)
      .where(and(eq(archetype.teamId, teamId), ne(archetype.canonicalId, archetype.id)))
    await tx.delete(archetype).where(eq(archetype.teamId, teamId))
    await tx.delete(season).where(eq(season.teamId, teamId))
    await tx.delete(invite).where(eq(invite.teamId, teamId))
    await tx.delete(membership).where(eq(membership.teamId, teamId)) // membership flags cascade
    await tx.delete(featureFlag).where(eq(featureFlag.teamId, teamId))
    await tx.delete(team).where(eq(team.id, teamId))
    return true
  })
}

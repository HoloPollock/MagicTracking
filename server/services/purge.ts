import { lt, or } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { session, verification } from '../db/schema/auth'
import { idempotencyRecord } from '../db/schema/matches'
import { invite } from '../db/schema/team'

const HOUR = 60 * 60 * 1000
/** Retry records are kept 24 hours (#108 item 1); a retry after that is a new request. */
export const IDEMPOTENCY_TTL_MS = 24 * HOUR
/** Expired or revoked invites are kept 30 days (#108 item 2); unexpired, unrevoked ones stay. */
export const INVITE_RETENTION_MS = 30 * 24 * HOUR

export type PurgeCounts = {
  idempotencyRecords: number
  sessions: number
  verifications: number
  invites: number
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
  }
}

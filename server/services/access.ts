import { createHash } from 'node:crypto'
import { and, desc, eq, type SQL } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import {
  INVITE_TOKEN_MIN,
  INVITE_TOKEN_PATTERN,
  type AccessResponse,
  type InvitePreviewResponse,
  type JoinResponse,
} from '../../shared/contracts/access'
import { isPathId } from '../../shared/contracts/common'
import { invite, membership, team } from '../db/schema/team'
import type { Db } from '../db/types'
import { canGenerateInvite, type Role } from '../policies/permissions'

/** `GET /access`: the user's most relevant membership; an active one wins over a removed one. */
export async function readAccess(db: NodePgDatabase, userId: string): Promise<AccessResponse> {
  const rows = await db
    .select({ status: membership.status, teamName: team.name })
    .from(membership)
    .innerJoin(team, eq(team.id, membership.teamId))
    .where(eq(membership.userId, userId))
    .orderBy(desc(membership.createdAt))
  const active = rows.find((r) => r.status === 'active')
  if (active) return { access: 'active', teamName: active.teamName }
  const removed = rows[0]
  return removed
    ? { access: 'removed', teamName: removed.teamName }
    : { access: 'none', teamName: null }
}

/** Invites store only this hash (BACKEND_ARCHITECTURE §5); invite creation (M8) uses it too. */
export const hashInviteToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex')

type InviteCheck =
  | { status: 'valid'; inviteId: string; teamId: string; teamName: string }
  | { status: 'invalid' | 'expired' | 'revoked' }

/** An invite's current state; `revoked` also covers a creator who lost invitation authority. */
async function checkInvite(db: Db, where: SQL, now: Date): Promise<InviteCheck> {
  const [row] = await db
    .select({
      inviteId: invite.id,
      teamId: invite.teamId,
      expiresAt: invite.expiresAt,
      revokedAt: invite.revokedAt,
      teamName: team.name,
      creatorStatus: membership.status,
      creatorRole: membership.role,
      creatorId: membership.id,
    })
    .from(invite)
    .innerJoin(team, eq(team.id, invite.teamId))
    .innerJoin(
      membership,
      and(eq(membership.id, invite.creatorMembershipId), eq(membership.teamId, invite.teamId)),
    )
    .where(where)
    // Inside `POST /join`'s transaction, a concurrent revoke or creator demotion waits for it.
    .for('share', { of: [invite, membership] })
  if (!row) return { status: 'invalid' }
  const creatorCanInvite =
    row.creatorStatus === 'active' &&
    canGenerateInvite({ membershipId: row.creatorId, role: row.creatorRole as Role })
  if (row.revokedAt || !creatorCanInvite) return { status: 'revoked' }
  if (row.expiresAt && row.expiresAt <= now) return { status: 'expired' }
  return { status: 'valid', inviteId: row.inviteId, teamId: row.teamId, teamName: row.teamName }
}

/** The invite a raw token names; a short or malformed token is `invalid` without a query. */
export function lookupInvite(db: Db, token: string, now = new Date()): Promise<InviteCheck> {
  if (token.length < INVITE_TOKEN_MIN || !INVITE_TOKEN_PATTERN.test(token)) {
    return Promise.resolve({ status: 'invalid' })
  }
  return checkInvite(db, eq(invite.tokenHash, hashInviteToken(token)), now)
}

/** `POST /invites/preview`. Never reveals the creator, counts, or other invites. */
export async function previewInvite(
  db: Db,
  token: string,
  now = new Date(),
): Promise<InvitePreviewResponse> {
  const found = await lookupInvite(db, token, now)
  return found.status === 'valid'
    ? { status: 'valid', teamName: found.teamName }
    : { status: found.status }
}

/**
 * `POST /join` (BACKEND_ARCHITECTURE §6 steps 3–4): revalidate the invite after sign-in and create
 * member access in one transaction. New members start as `member`; an existing membership is
 * never changed, so an active member keeps their role and a removed one stays removed.
 */
export async function redeemInvite(
  db: NodePgDatabase,
  user: { id: string; displayName: string },
  ref: { token: string } | { inviteId: string } | null,
  now = new Date(),
): Promise<JoinResponse> {
  if (!ref) return { outcome: 'invalid' }
  return db.transaction(async (tx) => {
    const found =
      'token' in ref
        ? await lookupInvite(tx, ref.token, now)
        : isPathId(ref.inviteId)
          ? await checkInvite(tx, eq(invite.id, ref.inviteId), now)
          : ({ status: 'invalid' } as const)
    if (found.status !== 'valid') return { outcome: found.status }
    const { teamId, teamName } = found
    // A concurrent redemption by the same user waits on the unique key, then inserts nothing.
    const [created] = await tx
      .insert(membership)
      .values({ teamId, userId: user.id, displayName: user.displayName, role: 'member' })
      .onConflictDoNothing({ target: [membership.teamId, membership.userId] })
      .returning({ id: membership.id })
    if (created) return { outcome: 'joined', teamId, teamName }
    const [existing] = await tx
      .select({ status: membership.status })
      .from(membership)
      .where(and(eq(membership.teamId, teamId), eq(membership.userId, user.id)))
    return existing?.status === 'active'
      ? { outcome: 'already_member', teamId, teamName }
      : { outcome: 'access_removed', teamName }
  })
}

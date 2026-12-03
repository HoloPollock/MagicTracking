import { createHash } from 'node:crypto'
import { and, desc, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import {
  INVITE_TOKEN_MIN,
  INVITE_TOKEN_PATTERN,
  type AccessResponse,
  type InvitePreviewResponse,
} from '../../shared/contracts/access'
import { invite, membership, team } from '../db/schema/team'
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

/** `POST /invites/preview`. Read-only; never reveals the creator, counts, or other invites. */
export async function previewInvite(
  db: NodePgDatabase,
  token: string,
  now = new Date(),
): Promise<InvitePreviewResponse> {
  if (token.length < INVITE_TOKEN_MIN || !INVITE_TOKEN_PATTERN.test(token)) {
    return { status: 'invalid' }
  }
  const [row] = await db
    .select({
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
    .where(eq(invite.tokenHash, hashInviteToken(token)))
  if (!row) return { status: 'invalid' }
  const creatorCanInvite =
    row.creatorStatus === 'active' &&
    canGenerateInvite({ membershipId: row.creatorId, role: row.creatorRole as Role })
  if (row.revokedAt || !creatorCanInvite) return { status: 'revoked' }
  if (row.expiresAt && row.expiresAt <= now) return { status: 'expired' }
  return { status: 'valid', teamName: row.teamName }
}

import { randomBytes } from 'node:crypto'
import { and, desc, eq, sql, type SQL } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { isPathId } from '../../shared/contracts/common'
import type {
  CreateInviteRequest,
  CreateInviteResponse,
  Invite,
  InviteListResponse,
} from '../../shared/contracts/team'
import { invite, membership, team } from '../db/schema/team'
import type { Db } from '../db/types'
import { recheckMembership, type ResolvedMembership } from '../policies/membership'
import { canGenerateInvite, canRevokeInvite } from '../policies/permissions'
import { AppError } from '../utils/errors'
import { hashInviteToken } from './access'

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000

const forbidden = () =>
  new AppError('forbidden', 'Only team sharers and admins can manage invite links.')

function assertCanInvite(viewer: ResolvedMembership) {
  if (!canGenerateInvite(viewer)) throw forbidden()
}

/** Invite rows with their creator, team-scoped; newest first. Never selects the token hash. */
function readInvites(db: Db, teamId: string, where: SQL | undefined, now: Date) {
  return db
    .select({
      id: invite.id,
      creatorId: membership.id,
      creatorName: membership.displayName,
      expiresAt: invite.expiresAt,
      createdAt: invite.createdAt,
      revokedAt: invite.revokedAt,
    })
    .from(invite)
    .innerJoin(membership, eq(membership.id, invite.creatorMembershipId))
    .where(and(eq(invite.teamId, teamId), where))
    .orderBy(desc(invite.createdAt), desc(invite.id))
    .then((rows) =>
      rows.map((r): Invite => ({
        id: r.id,
        creator: { membershipId: r.creatorId, displayName: r.creatorName },
        status: r.revokedAt ? 'revoked' : r.expiresAt && r.expiresAt <= now ? 'expired' : 'active',
        expiresAt: r.expiresAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
        revokedAt: r.revokedAt?.toISOString() ?? null,
      })),
    )
}

/** `POST /invites`: a new link by the caller; the raw token is returned this once, never stored. */
export async function createInvite(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
  input: CreateInviteRequest,
  now = new Date(),
): Promise<CreateInviteResponse> {
  assertCanInvite(viewer)
  const token = randomBytes(32).toString('base64url')
  return db.transaction(async (tx) => {
    await tx.select({ id: team.id }).from(team).where(eq(team.id, viewer.teamId)).for('key share')
    assertCanInvite(await recheckMembership(tx, viewer))
    const [row] = await tx
      .insert(invite)
      .values({
        teamId: viewer.teamId,
        creatorMembershipId: viewer.membershipId,
        tokenHash: hashInviteToken(token),
        expiresAt: input.expiresIn === 'never' ? null : new Date(now.getTime() + SEVEN_DAYS_MS),
        createdAt: now,
      })
      .returning({ id: invite.id })
    if (!row) throw new Error('invite insert returned no row')
    const [created] = await readInvites(tx, viewer.teamId, eq(invite.id, row.id), now)
    return { ...created!, token }
  })
}

/** `GET /invites`: every link for an admin; a team sharer sees only their own. */
export async function listInvites(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
  now = new Date(),
): Promise<InviteListResponse> {
  assertCanInvite(viewer)
  const own =
    viewer.role === 'admin' ? undefined : eq(invite.creatorMembershipId, viewer.membershipId)
  return { invites: await readInvites(db, viewer.teamId, own, now) }
}

/** `DELETE /invites/:id`: revoke; revoking again keeps the first `revokedAt`. */
export async function revokeInvite(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
  id: string,
): Promise<void> {
  assertCanInvite(viewer)
  await db.transaction(async (tx) => {
    const current = await recheckMembership(tx, viewer)
    assertCanInvite(current)
    const [row] = isPathId(id)
      ? await tx
          .select({ creator: invite.creatorMembershipId })
          .from(invite)
          .where(and(eq(invite.id, id), eq(invite.teamId, viewer.teamId)))
      : []
    if (!row) throw new AppError('not_found', 'That invite link does not exist.')
    if (!canRevokeInvite(current, row.creator)) {
      throw new AppError('forbidden', 'Team sharers can only revoke links they created.')
    }
    await tx
      .update(invite)
      .set({ revokedAt: sql`coalesce(${invite.revokedAt}, now())` })
      .where(eq(invite.id, id))
  })
}

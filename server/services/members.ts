import { and, asc, eq, isNull, or, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { Viewer } from '../../shared/contracts/bootstrap'
import { isPathId } from '../../shared/contracts/common'
import {
  ERASED,
  LAST_ADMIN,
  type Member,
  type MemberListResponse,
  type UpdateMemberRequest,
} from '../../shared/contracts/team'
import { session } from '../db/schema/auth'
import { invite, membership } from '../db/schema/team'
import type { Db } from '../db/types'
import { lockTeam, type ResolvedMembership } from '../policies/membership'
import { canChangeAdmin, canManageMembers, type Role } from '../policies/permissions'
import { AppError, fieldError } from '../utils/errors'

const forbidden = () => new AppError('forbidden', 'Only admins can change team members.')
const notFound = () => new AppError('not_found', 'That member does not exist.')

const memberColumns = {
  membershipId: membership.id,
  displayName: membership.displayName,
  role: membership.role,
  status: membership.status,
  removedAt: membership.removedAt,
}

type MemberRow = { membershipId: string; role: string; status: string; removedAt: Date | null }

const toMember = <T extends MemberRow>(r: T, viewerId: string) => ({
  ...r,
  role: r.role as Role,
  status: r.status as Member['status'],
  removedAt: r.removedAt?.toISOString() ?? null,
  isSelf: r.membershipId === viewerId,
})

/** `GET /members`: the whole roster, former members included; never emails or user ids. */
export async function listMembers(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
): Promise<MemberListResponse> {
  const rows = await db
    .select(memberColumns)
    .from(membership)
    .where(eq(membership.teamId, viewer.teamId))
    .orderBy(asc(membership.status), asc(membership.displayName), asc(membership.id))
  return { members: rows.map((r) => toMember(r, viewer.membershipId)) }
}

/** Stop every link the member created that is not revoked yet. */
export const revokeInvitesBy = (tx: Db, membershipId: string) =>
  tx
    .update(invite)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(invite.creatorMembershipId, membershipId), isNull(invite.revokedAt)))

/**
 * `PATCH /members/:id` (admins only): a role change, a removal, or a restore. The team is locked
 * first, so `leaveTeam` and `erase-member` count a member restored here; then its active admins and
 * the target, so two concurrent demotions can't both pass the last-admin check (`canChangeAdmin`).
 */
export async function updateMember(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
  id: string,
  input: UpdateMemberRequest,
): Promise<Member> {
  if (!canManageMembers(viewer)) throw forbidden()
  if (!isPathId(id)) throw notFound()
  return db.transaction(async (tx) => {
    await lockTeam(tx, viewer.teamId, 'no key update')
    const rows = await tx
      .select({ ...memberColumns, userId: membership.userId })
      .from(membership)
      .where(
        and(
          eq(membership.teamId, viewer.teamId),
          or(
            eq(membership.id, id),
            and(eq(membership.role, 'admin'), eq(membership.status, 'active')),
          ),
        ),
      )
      .orderBy(asc(membership.id))
      .for('no key update')
    const activeAdminIds = rows
      .filter((r) => r.role === 'admin' && r.status === 'active')
      .map((r) => r.membershipId)
    // The viewer may have lost admin since the request started.
    if (!activeAdminIds.includes(viewer.membershipId)) throw forbidden()
    const target = rows.find((r) => r.membershipId === id)
    if (!target) throw notFound()
    const role = target.role as Role
    const isActive = target.status === 'active'

    if ('role' in input) {
      // A removed member's role may change too; it has no effect, since restore resets it to member.
      if (isActive && !canChangeAdmin({ membershipId: id, role }, input, activeAdminIds)) {
        throw fieldError('role', LAST_ADMIN, 'The team needs at least one admin.')
      }
      await tx
        .update(membership)
        .set({ role: input.role, updatedAt: sql`now()` })
        .where(eq(membership.id, id))
      if (input.role === 'member') await revokeInvitesBy(tx, id)
    } else if (input.status === 'removed') {
      if (isActive) {
        if (!canChangeAdmin({ membershipId: id, role }, 'remove', activeAdminIds)) {
          throw fieldError('status', LAST_ADMIN, 'The team needs at least one admin.')
        }
        await tx
          .update(membership)
          .set({ status: 'removed', removedAt: sql`now()`, updatedAt: sql`now()` })
          .where(eq(membership.id, id))
        // Sign them out only if no other team still has them (MULTI_TEAM §7); either way every
        // request resolves the path team, so this team's access ends now.
        // Unlocked read: two teams removing the same user at once may both keep the sessions, which
        // then reach nothing, since every request resolves membership again.
        if (target.userId) {
          const [other] = await tx
            .select({ id: membership.id })
            .from(membership)
            .where(and(eq(membership.userId, target.userId), eq(membership.status, 'active')))
            .limit(1)
          if (!other) await tx.delete(session).where(eq(session.userId, target.userId))
        }
      }
      await revokeInvitesBy(tx, id)
    } else if (!isActive) {
      // An erased member has no sign-in left to restore; they need a new invite (#261).
      if (!target.userId) {
        throw fieldError('status', ERASED, 'This former member has no sign-in left to restore.')
      }
      await tx
        .update(membership)
        .set({ status: 'active', role: 'member', removedAt: null, updatedAt: sql`now()` })
        .where(eq(membership.id, id))
    }

    const [updated] = await tx.select(memberColumns).from(membership).where(eq(membership.id, id))
    return toMember(updated!, viewer.membershipId)
  })
}

/**
 * `PATCH /me/name`: the caller renames their own membership, and only while it is still active
 * (a removal between resolving the viewer and this update is `access_removed`).
 */
export async function renameSelf(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
  displayName: string,
): Promise<Viewer> {
  const [row] = await db
    .update(membership)
    .set({ displayName, updatedAt: sql`now()` })
    .where(and(eq(membership.id, viewer.membershipId), eq(membership.status, 'active')))
    .returning({ membershipId: membership.id, displayName: membership.displayName })
  if (!row) throw new AppError('access_removed', 'You do not have access to this team.')
  return { ...row, role: viewer.role }
}

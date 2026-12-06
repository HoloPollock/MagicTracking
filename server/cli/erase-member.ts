import { and, asc, eq, inArray, or, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { isPathId } from '../../shared/contracts/common'
import { account, session, user } from '../db/schema/auth'
import { membership } from '../db/schema/team'
import { canChangeAdmin, type Role } from '../policies/permissions'
import { revokeInvitesBy } from '../services/members'

/*
 * On-request erasure of a member's sign-in identity (owner decision #232 2A), run by an operator.
 * Not a route: Nitro only serves server/api/**.
 *
 *   bun server/cli/erase-member.run.ts <membership-id>
 *
 * Deletes the Better Auth user (its accounts, sessions, and hashed email go with it) and turns
 * every membership of that user into a removed "Former member". Matches, decks, and reports stay.
 */

export const FORMER_MEMBER = 'Former member'

/** The CLI's own refusals: safe to print (IDs only). Any other error is printed generically. */
export class EraseRefused extends Error {}

export type EraseResult =
  | { status: 'erased'; membershipIds: string[]; accounts: number; sessions: number }
  | { status: 'already_erased' }

/** One transaction; refuses, changing nothing, if it would leave a team with no active admin. */
export async function eraseMember(db: NodePgDatabase, membershipId: string): Promise<EraseResult> {
  if (!isPathId(membershipId)) throw new EraseRefused('That is not a membership id.')
  return db.transaction(async (tx) => {
    const [target] = await tx
      .select({ userId: membership.userId })
      .from(membership)
      .where(eq(membership.id, membershipId))
    if (!target) throw new EraseRefused(`No membership ${membershipId}.`)
    const userId = target.userId
    if (!userId) return { status: 'already_erased' }
    // Lock the user first: a concurrent join's membership insert needs a key-share lock on this
    // row, so it waits and then fails, instead of adding an active membership we'd miss below.
    await tx.select({ id: user.id }).from(user).where(eq(user.id, userId)).for('update')

    // Lock the user's memberships and their teams' active admins in one id order, like
    // updateMember, so a concurrent demotion can't slip past the last-admin check.
    const teamsOfUser = tx
      .select({ teamId: membership.teamId })
      .from(membership)
      .where(eq(membership.userId, userId))
    const rows = await tx
      .select({
        id: membership.id,
        teamId: membership.teamId,
        userId: membership.userId,
        role: membership.role,
        status: membership.status,
      })
      .from(membership)
      .where(
        or(
          eq(membership.userId, userId),
          and(
            inArray(membership.teamId, teamsOfUser),
            eq(membership.role, 'admin'),
            eq(membership.status, 'active'),
          ),
        ),
      )
      .orderBy(asc(membership.id))
      .for('update')
    const own = rows.filter((r) => r.userId === userId)
    // A concurrent erasure got there first.
    if (own.length === 0) return { status: 'already_erased' }
    for (const m of own) {
      const admins = rows
        .filter((r) => r.teamId === m.teamId && r.role === 'admin' && r.status === 'active')
        .map((r) => r.id)
      if (
        m.status === 'active' &&
        !canChangeAdmin({ membershipId: m.id, role: m.role as Role }, 'remove', admins)
      ) {
        throw new EraseRefused(
          `Refusing: membership ${m.id} is the last active admin of team ${m.teamId}. Make another member admin first.`,
        )
      }
    }

    // Removed exactly as PATCH /members does (status, time, links), then renamed.
    await tx
      .update(membership)
      .set({
        displayName: FORMER_MEMBER,
        status: 'removed',
        removedAt: sql`coalesce(${membership.removedAt}, now())`,
        updatedAt: sql`now()`,
      })
      .where(eq(membership.userId, userId))
    for (const m of own) await revokeInvitesBy(tx, m.id)
    // Counted explicitly; the user delete would cascade them anyway.
    const sessions = await tx
      .delete(session)
      .where(eq(session.userId, userId))
      .returning({ id: session.id })
    const accounts = await tx
      .delete(account)
      .where(eq(account.userId, userId))
      .returning({ id: account.id })
    // `membership.user_id` becomes null (ON DELETE SET NULL).
    await tx.delete(user).where(eq(user.id, userId))
    return {
      status: 'erased',
      membershipIds: own.map((m) => m.id),
      accounts: accounts.length,
      sessions: sessions.length,
    }
  })
}

import { and, asc, eq, inArray, or, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { isPathId } from '../../shared/contracts/common'
import { account, session, user } from '../db/schema/auth'
import { memberPreference } from '../db/schema/catalog'
import { membership, team } from '../db/schema/team'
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
  | {
      status: 'erased'
      membershipIds: string[]
      /** Teams the user was the only active member of; now marked for the purge (#444 5a). */
      emptiedTeamIds: string[]
      accounts: number
      sessions: number
    }
  | { status: 'already_erased' }

/**
 * One transaction. Refuses, changing nothing, if it would leave a team that still has active
 * members with no active admin. A team the user was the only active member of is marked emptied.
 */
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

    // Lock the user's teams first, then the memberships, in id order (#444 5a), like leaving a
    // team does, so the two can't deadlock and no concurrent change slips past the checks below.
    const teamsOfUser = tx
      .select({ teamId: membership.teamId })
      .from(membership)
      .where(eq(membership.userId, userId))
    await tx
      .select({ id: team.id })
      .from(team)
      .where(inArray(team.id, teamsOfUser))
      .orderBy(asc(team.id))
      .for('update')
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
          and(inArray(membership.teamId, teamsOfUser), eq(membership.status, 'active')),
        ),
      )
      .orderBy(asc(membership.id))
      .for('update')
    const own = rows.filter((r) => r.userId === userId)
    // A concurrent erasure got there first.
    if (own.length === 0) return { status: 'already_erased' }
    // Their own data, not team history: erasure deletes it, removal keeps it (#514).
    // Before the refusal check on purpose: its test then proves a failed erase rolls this back.
    await tx.delete(memberPreference).where(
      inArray(
        memberPreference.membershipId,
        own.map((m) => m.id),
      ),
    )
    const emptiedTeamIds: string[] = []
    for (const m of own.filter((r) => r.status === 'active')) {
      const others = rows.filter(
        (r) => r.teamId === m.teamId && r.userId !== userId && r.status === 'active',
      )
      if (others.length === 0) {
        emptiedTeamIds.push(m.teamId)
        continue
      }
      const admins = rows
        .filter((r) => r.teamId === m.teamId && r.role === 'admin' && r.status === 'active')
        .map((r) => r.id)
      if (!canChangeAdmin({ membershipId: m.id, role: m.role as Role }, 'remove', admins)) {
        throw new EraseRefused(
          `Refusing: membership ${m.id} is the last active admin of team ${m.teamId}, which has ` +
            `other active members. Make one of them admin first.`,
        )
      }
    }
    if (emptiedTeamIds.length > 0) {
      await tx
        .update(team)
        .set({ emptiedAt: sql`now()` })
        .where(inArray(team.id, emptiedTeamIds))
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
      emptiedTeamIds,
      accounts: accounts.length,
      sessions: sessions.length,
    }
  })
}

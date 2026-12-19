import { and, eq, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import {
  MEMBER_NAME_MAX,
  TEAM_NAME_MAX,
  memberNameSchema,
  teamNameSchema,
} from '../../shared/contracts/common'
import { account } from '../db/schema/auth'
import { membership, team } from '../db/schema/team'

/*
 * First-admin bootstrap (BACKEND_ARCHITECTURE §6 "Initial admin"), run by an operator. Not a
 * route: Nitro only serves server/api/**, so nothing here is reachable over HTTP.
 *
 *   bun run admin:bootstrap -- <provider> <provider-account-id> "<display name>" "<team name>"
 *
 * The person signs in once first, so their provider identity exists; this ties the admin to that
 * expected identity instead of making the first visitor an admin.
 */

/** The CLI's own refusals: safe to print (no row values). Any other error is printed generically. */
export class FirstAdminRefused extends Error {}

export type FirstAdminInput = {
  providerId: 'google' | 'discord'
  accountId: string
  displayName: string
  teamName: string
}

/** Creates the team and its admin in one transaction; refuses once any membership exists. */
export async function bootstrapFirstAdmin(db: NodePgDatabase, input: FirstAdminInput) {
  const displayName = memberNameSchema.safeParse(input.displayName)
  const teamName = teamNameSchema.safeParse(input.teamName)
  if (!displayName.success || !teamName.success) {
    throw new FirstAdminRefused(
      `Display name must be 1–${MEMBER_NAME_MAX} characters and team name 1–${TEAM_NAME_MAX}, after trimming.`,
    )
  }

  return db.transaction(async (tx) => {
    // Serialize concurrent bootstraps so two operators cannot both pass the "no members" check.
    await tx.execute(sql`LOCK TABLE membership IN SHARE ROW EXCLUSIVE MODE`)
    const [existing] = await tx.select({ id: membership.id }).from(membership).limit(1)
    if (existing) {
      throw new FirstAdminRefused('Refusing: the team already has members. Bootstrap runs once.')
    }

    const [identity] = await tx
      .select({ userId: account.userId })
      .from(account)
      .where(and(eq(account.providerId, input.providerId), eq(account.accountId, input.accountId)))
    if (!identity) {
      throw new FirstAdminRefused(
        `No ${input.providerId} sign-in found for that account id. Sign in once first.`,
      )
    }

    const [newTeam] = await tx
      .insert(team)
      .values({ name: teamName.data })
      .returning({ id: team.id })
    if (!newTeam) throw new Error('Team insert returned no row.')
    const [admin] = await tx
      .insert(membership)
      .values({
        teamId: newTeam.id,
        userId: identity.userId,
        displayName: displayName.data,
        role: 'admin',
      })
      .returning({ id: membership.id })
    if (!admin) throw new Error('Membership insert returned no row.')
    return { teamId: newTeam.id, membershipId: admin.id }
  })
}

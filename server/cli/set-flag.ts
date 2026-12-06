import { eq, notInArray, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { isPathId } from '../../shared/contracts/common'
import { FLAG_KEYS, type FlagKey } from '../../shared/flags'
import { featureFlag } from '../db/schema/flags'
import { membership, team } from '../db/schema/team'

/*
 * Turn a feature flag on or off without a deploy (spike #260), run by an operator. Not a route:
 * Nitro only serves server/api/**, so nothing here is reachable over HTTP.
 *
 *   bun server/cli/set-flag.run.ts <key> on|off [--team <id> | --membership <id>]
 *   bun server/cli/set-flag.run.ts --prune
 *
 * Takes effect on the viewer's next /bootstrap. Prints IDs only.
 */

/** The CLI's own refusals: safe to print (IDs only). Any other error is printed generically. */
export class FlagRefused extends Error {}

export type FlagTarget =
  { scope: 'global' } | { scope: 'team'; id: string } | { scope: 'membership'; id: string }

export type FlagCommand =
  { action: 'set'; key: string; enabled: boolean; target: FlagTarget } | { action: 'prune' }

/** Parses the command line; null means it is not a valid command (print usage). */
export function parseFlagArgs(args: readonly string[]): FlagCommand | null {
  if (args.length === 1 && args[0] === '--prune') return { action: 'prune' }
  const [key, value, option, id, ...rest] = args
  if (!key || (value !== 'on' && value !== 'off') || rest.length > 0) return null
  const enabled = value === 'on'
  if (option === undefined) return { action: 'set', key, enabled, target: { scope: 'global' } }
  if ((option === '--team' || option === '--membership') && id) {
    return {
      action: 'set',
      key,
      enabled,
      target: { scope: option === '--team' ? 'team' : 'membership', id },
    }
  }
  return null
}

const isFlagKey = (key: string): key is FlagKey => (FLAG_KEYS as string[]).includes(key)

/** Upserts one flag value in one transaction; setting the same value again changes nothing else. */
export async function setFlag(
  db: NodePgDatabase,
  key: string,
  enabled: boolean,
  target: FlagTarget,
) {
  if (!isFlagKey(key)) {
    throw new FlagRefused(`Unknown flag "${key}". Declared flags: ${FLAG_KEYS.join(', ')}.`)
  }
  if (target.scope !== 'global' && !isPathId(target.id)) {
    throw new FlagRefused(`That is not a ${target.scope} id.`)
  }
  return db.transaction(async (tx) => {
    if (target.scope !== 'global') {
      const table = target.scope === 'team' ? team : membership
      const [found] = await tx.select({ id: table.id }).from(table).where(eq(table.id, target.id))
      if (!found) throw new FlagRefused(`No ${target.scope} ${target.id}.`)
    }
    await tx
      .insert(featureFlag)
      .values({
        key,
        scope: target.scope,
        teamId: target.scope === 'team' ? target.id : null,
        membershipId: target.scope === 'membership' ? target.id : null,
        enabled,
      })
      .onConflictDoUpdate({
        target: [featureFlag.key, featureFlag.teamId, featureFlag.membershipId],
        set: { enabled, updatedAt: sql`now()` },
      })
  })
}

/** Deletes rows for keys no longer declared (retiring a flag); returns how many. */
export async function pruneFlags(db: NodePgDatabase) {
  const gone = await db
    .delete(featureFlag)
    .where(notInArray(featureFlag.key, FLAG_KEYS))
    .returning({ key: featureFlag.key })
  return gone.length
}

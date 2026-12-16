import { and, eq, inArray, or } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { resolveFlags, type FlagViewer } from '../../shared/domain/resolve-flags'
import { FLAG_KEYS, type FlagKey } from '../../shared/flags'
import { featureFlag } from '../db/schema/flags'
import { noSuchRoute } from '../utils/errors'

/**
 * Every declared flag for the viewer, in one query. `key` leads the unique index; the table holds
 * a few rows per flag, so the target filter needs no index of its own.
 * A query error fails the request like any DB error; a flag never turns on by accident.
 * A null viewer (no team, `GET/POST /teams`) gets the global values.
 */
export async function readFlags(db: NodePgDatabase, viewer: FlagViewer | null) {
  const rows = await db
    .select({
      key: featureFlag.key,
      teamId: featureFlag.teamId,
      membershipId: featureFlag.membershipId,
      enabled: featureFlag.enabled,
    })
    .from(featureFlag)
    .where(
      and(
        inArray(featureFlag.key, FLAG_KEYS),
        or(
          viewer ? eq(featureFlag.membershipId, viewer.membershipId) : undefined,
          viewer ? eq(featureFlag.teamId, viewer.teamId) : undefined,
          eq(featureFlag.scope, 'global'),
        ),
      ),
    )
  return resolveFlags(rows, viewer)
}

/** In a flagged route: when `key` is off for the viewer, the same 404 as an unknown API route. */
export async function requireFlag(db: NodePgDatabase, viewer: FlagViewer | null, key: FlagKey) {
  if (!(await readFlags(db, viewer))[key]) throw noSuchRoute()
}

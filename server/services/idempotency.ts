import { createHash } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import { idempotencyRecord } from '../db/schema/matches'
import type { Db } from '../db/types'
import { AppError } from '../utils/errors'

/*
 * Retry-safe creates (BACKEND_ARCHITECTURE §5, §7). In the create's own transaction: claim the
 * key, replay if it was used, and otherwise insert the claim with its response next to the new row.
 */

/** Key order must not change the hash, so objects are serialized with sorted keys. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export const hashRequest = (request: unknown) =>
  createHash('sha256').update(canonicalJson(request)).digest('hex')

type Claim = Pick<
  typeof idempotencyRecord.$inferInsert,
  'actorMembershipId' | 'operation' | 'key' | 'requestHash'
>

/**
 * The response stored for this key, or undefined if it is new; a different request under the same
 * key is 409. A per-member, per-operation, per-key advisory lock, held until the transaction ends,
 * makes concurrent retries wait and then replay.
 */
export async function claimKey(tx: Db, claim: Claim, what: 'match' | 'deck'): Promise<unknown> {
  const { actorMembershipId, operation, key, requestHash } = claim
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${actorMembershipId}:${operation}:${key}`}, 0))`,
  )
  const [previous] = await tx
    .select({ requestHash: idempotencyRecord.requestHash, response: idempotencyRecord.response })
    .from(idempotencyRecord)
    .where(
      and(
        eq(idempotencyRecord.actorMembershipId, actorMembershipId),
        eq(idempotencyRecord.operation, operation),
        eq(idempotencyRecord.key, key),
      ),
    )
  if (previous && previous.requestHash !== requestHash) {
    throw new AppError(
      'idempotency_conflict',
      `This submission ID was already used for a different ${what}.`,
    )
  }
  return previous?.response
}

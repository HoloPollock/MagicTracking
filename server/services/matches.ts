import { createHash } from 'node:crypto'
import { z } from 'zod'
import { and, eq, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type {
  CreateMatchRequest,
  EditMatchRequest,
  ListedMatch,
  Match,
} from '../../shared/contracts/matches'
import { validateMatchResult } from '../../shared/domain/match-result'
import { archetype, deck } from '../db/schema/catalog'
import { game, idempotencyRecord, match } from '../db/schema/matches'
import type { Db } from '../db/types'
import { resolveMembership, type ResolvedMembership } from '../policies/membership'
import { canManageOwn } from '../policies/permissions'
import { AppError } from '../utils/errors'
import { getMatch } from './match-list'

const OPERATION = 'match.create'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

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

const fieldError = (path: string, code: string, message: string) =>
  new AppError('validation_failed', message, { fieldErrors: { [path]: [{ code, message }] } })

type ResultInput = CreateMatchRequest['result']

/** An omitted `drawConfirmed` and `false` are the same request. */
const toDomainResult = (result: ResultInput) =>
  result.mode === 'games'
    ? { mode: 'games' as const, games: result.games, drawConfirmed: result.drawConfirmed === true }
    : result

/** The domain's result rules; field paths are its own (`games.1`, `outcome`), as in the logger. */
function checkResult(result: ReturnType<typeof toDomainResult>) {
  const checked = validateMatchResult(result)
  if (!checked.ok) {
    throw new AppError('invalid_result', 'Check the match result.', {
      fieldErrors: checked.fieldErrors,
    })
  }
  return checked
}

/** A known opponent must be one of the team's archetypes in the match's format. */
async function resolveOpponent(
  tx: Db,
  teamId: string,
  format: string,
  input: CreateMatchRequest['opponent'],
): Promise<Match['opponent']> {
  if (input.kind === 'unknown') return { kind: 'unknown' }
  const [o] = UUID.test(input.archetypeId)
    ? await tx
        .select({ id: archetype.id, displayName: archetype.displayName })
        .from(archetype)
        .where(
          and(
            eq(archetype.id, input.archetypeId),
            eq(archetype.teamId, teamId),
            eq(archetype.format, format),
          ),
        )
    : []
  if (!o) {
    throw fieldError(
      'opponent.archetypeId',
      'archetype_not_in_format',
      'Choose an opponent archetype from this match’s format.',
    )
  }
  return { kind: 'known', archetype: o }
}

/**
 * `POST /matches` (BACKEND_ARCHITECTURE §7). Player, team, format, own archetype, and logged-at
 * time come from the server. Everything, the idempotency record included, commits in one
 * transaction; a per-member, per-key advisory lock makes concurrent retries wait and then replay.
 */
export async function createMatch(
  db: NodePgDatabase,
  user: { id: string } | null,
  input: CreateMatchRequest,
): Promise<Match> {
  const { idempotencyKey, ...request } = input
  const domainInput = toDomainResult(request.result)
  const requestHash = createHash('sha256')
    .update(canonicalJson({ ...request, result: domainInput }))
    .digest('hex')

  return db.transaction(async (tx) => {
    const viewer = await resolveMembership(tx, user)
    const checked = checkResult(domainInput)
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${viewer.membershipId}:${OPERATION}:${idempotencyKey}`}, 0))`,
    )
    const [previous] = await tx
      .select({ requestHash: idempotencyRecord.requestHash, response: idempotencyRecord.response })
      .from(idempotencyRecord)
      .where(
        and(
          eq(idempotencyRecord.actorMembershipId, viewer.membershipId),
          eq(idempotencyRecord.operation, OPERATION),
          eq(idempotencyRecord.key, idempotencyKey),
        ),
      )
    if (previous) {
      if (previous.requestHash !== requestHash) {
        throw new AppError(
          'idempotency_conflict',
          'This submission ID was already used for a different match.',
        )
      }
      // The note is not kept in the idempotency record; read it from the match itself.
      const replay = previous.response as Omit<Match, 'note'>
      const [saved] = await tx
        .select({ note: match.note })
        .from(match)
        .where(eq(match.id, replay.id))
      if (!saved) throw new AppError('not_found', 'That match no longer exists.')
      return { ...replay, note: saved.note }
    }

    // FOR SHARE: a concurrent edit or archive waits, so the snapshot matches the checked deck.
    const [d] = UUID.test(request.deckId)
      ? await tx
          .select({
            id: deck.id,
            name: deck.name,
            owner: deck.ownerMembershipId,
            format: deck.format,
            archivedAt: deck.archivedAt,
            archetypeId: archetype.id,
            archetypeName: archetype.displayName,
          })
          .from(deck)
          .innerJoin(archetype, eq(archetype.id, deck.archetypeId))
          .where(and(eq(deck.id, request.deckId), eq(deck.teamId, viewer.teamId)))
          .for('share', { of: deck })
      : []
    if (!d) throw new AppError('not_found', 'That deck does not exist.')
    if (d.owner !== viewer.membershipId) {
      throw new AppError('forbidden', 'You can only log matches with your own decks.')
    }
    if (d.archivedAt) throw fieldError('deckId', 'deck_archived', 'This deck is archived.')

    const opponent = await resolveOpponent(tx, viewer.teamId, d.format, request.opponent)

    const games = request.result.mode === 'games' ? request.result.games : []
    const [row] = await tx
      .insert(match)
      .values({
        teamId: viewer.teamId,
        reporterMembershipId: viewer.membershipId,
        deckId: d.id,
        format: d.format,
        ownArchetypeId: d.archetypeId,
        opponentStatus: opponent.kind,
        opponentArchetypeId: opponent.kind === 'known' ? opponent.archetype.id : null,
        entryMode: request.result.mode,
        outcome: checked.outcome,
        note: request.note ?? null,
      })
      .returning({
        id: match.id,
        loggedAt: match.loggedAt,
        updatedAt: match.updatedAt,
        version: match.version,
      })
    if (!row) throw new Error('match insert returned no row')
    if (games.length > 0) {
      await tx
        .insert(game)
        .values(games.map((result, i) => ({ matchId: row.id, ordinal: i + 1, result })))
    }

    const response: Match = {
      id: row.id,
      reporter: { membershipId: viewer.membershipId, displayName: viewer.displayName },
      deck: { id: d.id, name: d.name },
      format: d.format as Match['format'],
      ownArchetype: { id: d.archetypeId, displayName: d.archetypeName },
      opponent,
      mode: request.result.mode,
      games: [...games],
      outcome: checked.outcome,
      note: request.note ?? null,
      loggedAt: row.loggedAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      version: row.version,
    }
    // Stored without the note, so match notes live only on the match row.
    const stored: Partial<Match> = { ...response }
    delete stored.note
    await tx.insert(idempotencyRecord).values({
      actorMembershipId: viewer.membershipId,
      operation: OPERATION,
      key: idempotencyKey,
      requestHash,
      response: stored,
    })
    return response
  })
}

/**
 * `DELETE /matches/:id`: only the reporter, admins included (BACKEND_ARCHITECTURE §7). Another
 * team's, missing, or non-UUID: 404. Game rows go with the match (`ON DELETE CASCADE`).
 */
export async function deleteMatch(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
  id: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = z.uuid().safeParse(id).success
      ? await tx
          .select({ reporter: match.reporterMembershipId })
          .from(match)
          .where(and(eq(match.id, id), eq(match.teamId, viewer.teamId)))
          .for('update')
      : []
    if (!row) throw new AppError('not_found', 'That match does not exist.')
    if (!canManageOwn(viewer, row.reporter)) {
      throw new AppError('forbidden', 'Only the player who logged this match can delete it.')
    }
    await tx.delete(match).where(eq(match.id, id))
  })
}

/**
 * `PATCH /matches/:id`: the reporter replaces opponent, result, and note at the stored version
 * (BACKEND_ARCHITECTURE §7). Deck, format, own archetype, and logged-at time never change; the
 * opponent is checked against the match's recorded format. Game rows are replaced in the same
 * transaction, and the row lock makes a concurrent edit at the same version get `stale_edit`.
 */
export async function editMatch(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
  id: string,
  input: EditMatchRequest,
): Promise<ListedMatch> {
  return db.transaction(async (tx) => {
    const [row] = z.uuid().safeParse(id).success
      ? await tx
          .select({
            reporter: match.reporterMembershipId,
            format: match.format,
            version: match.version,
          })
          .from(match)
          .where(and(eq(match.id, id), eq(match.teamId, viewer.teamId)))
          .for('update')
      : []
    if (!row) throw new AppError('not_found', 'That match does not exist.')
    if (!canManageOwn(viewer, row.reporter)) {
      throw new AppError('forbidden', 'Only the player who logged this match can edit it.')
    }
    if (input.version !== row.version) {
      throw new AppError('stale_edit', 'This match changed since you opened it. Reload and retry.')
    }
    const checked = checkResult(toDomainResult(input.result))
    const opponent = await resolveOpponent(tx, viewer.teamId, row.format, input.opponent)

    await tx
      .update(match)
      .set({
        opponentStatus: opponent.kind,
        opponentArchetypeId: opponent.kind === 'known' ? opponent.archetype.id : null,
        entryMode: input.result.mode,
        outcome: checked.outcome,
        note: input.note ?? null,
        version: sql`${match.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(eq(match.id, id))
    await tx.delete(game).where(eq(game.matchId, id))
    const games = input.result.mode === 'games' ? input.result.games : []
    if (games.length > 0) {
      await tx
        .insert(game)
        .values(games.map((result, i) => ({ matchId: id, ordinal: i + 1, result })))
    }
    return getMatch(tx, viewer, id)
  })
}

import { isPathId } from '../../shared/contracts/common'
import { and, eq, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type {
  CreateMatchRequest,
  EditMatchRequest,
  ListedMatch,
  Match,
} from '../../shared/contracts/matches'
import { validateMatchResult } from '../../shared/domain/match-result'
import {
  OPPONENT_MEMBER_INVALID,
  validateOpponentMember,
} from '../../shared/domain/teammate-opponent'
import { archetype, deck } from '../db/schema/catalog'
import { game, idempotencyRecord, match } from '../db/schema/matches'
import { membership } from '../db/schema/team'
import type { Db } from '../db/types'
import {
  lockTeam,
  recheckMembership,
  resolveMembership,
  type ResolvedMembership,
} from '../policies/membership'
import { canManageOwn } from '../policies/permissions'
import { AppError, fieldError, notFound } from '../utils/errors'
import { requireFlag } from './flags'
import { claimKey, hashRequest } from './idempotency'
import { getMatch } from './match-list'

const OPERATION = 'match.create'

/** What a retry record saved before match details existed (#548) replays. */
const NO_MATCH_DETAILS = { platform: null, playContext: null, playDraw: null } as const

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
  const [o] = isPathId(input.archetypeId)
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
 * The teammate opponent (#411, #419): an active member of the viewer's team other than themself, or, on
 * an edit, the teammate already stored even if since removed. Another team's id gets the same 422.
 * FOR SHARE: a concurrent removal waits, so a member can't be named as they are removed.
 */
async function resolveOpponentMember(
  tx: Db,
  viewer: ResolvedMembership,
  id: string | undefined,
  stored: string | null = null,
): Promise<Match['reporter'] | null> {
  if (id === undefined) return null
  const [m] = isPathId(id)
    ? await tx
        .select({
          membershipId: membership.id,
          displayName: membership.displayName,
          status: membership.status,
        })
        .from(membership)
        .where(and(eq(membership.id, id), eq(membership.teamId, viewer.teamId)))
        .for('share')
    : []
  // Compare the id the DB resolved: Postgres matches uuids in any letter case.
  const self = m && validateOpponentMember(viewer.membershipId, m.membershipId)
  if (self) {
    throw new AppError('validation_failed', 'Choose a teammate other than yourself.', {
      fieldErrors: self,
    })
  }
  if (!m || (m.status !== 'active' && m.membershipId !== stored)) {
    throw fieldError(
      'opponentMember',
      OPPONENT_MEMBER_INVALID,
      'Choose a current member of your team.',
    )
  }
  return { membershipId: m.membershipId, displayName: m.displayName }
}

/** Setting or clearing a match detail needs `matchDetails`; a request that names none does not. */
async function checkDetailsFlag(
  tx: NodePgDatabase,
  viewer: ResolvedMembership,
  { platform, playContext, playDraw }: Pick<EditMatchRequest, keyof typeof NO_MATCH_DETAILS>,
) {
  if ([platform, playContext, playDraw].some((detail) => detail !== undefined)) {
    await requireFlag(tx, viewer, 'matchDetails')
  }
}

/**
 * `POST /matches` (BACKEND_ARCHITECTURE §7). Player, team, format, own archetype, and logged-at
 * time come from the server. Everything, the idempotency record included, commits in one
 * transaction; a per-member, per-key advisory lock makes concurrent retries wait and then replay.
 */
export async function createMatch(
  db: NodePgDatabase,
  user: { id: string } | null,
  teamId: string,
  input: CreateMatchRequest,
): Promise<Match> {
  const { idempotencyKey, ...request } = input
  const domainInput = toDomainResult(request.result)
  const requestHash = hashRequest({ ...request, result: domainInput })

  return db.transaction(async (tx) => {
    const viewer = await resolveMembership(tx, user, teamId)
    await checkDetailsFlag(tx, viewer, request)
    const checked = checkResult(domainInput)
    const claim = {
      actorMembershipId: viewer.membershipId,
      operation: OPERATION,
      key: idempotencyKey,
      requestHash,
    }
    const previous = await claimKey(tx, claim, 'match')
    if (previous) {
      // Unedited: the original response, with note and teammate read from the match (notes live
      // only there; an erased teammate shows as a former member). Edited since: the current match.
      const replay = previous as Omit<
        Match,
        'note' | 'opponentMember' | keyof typeof NO_MATCH_DETAILS
      >
      const [saved] = await tx
        .select({
          version: match.version,
          note: match.note,
          mateId: membership.id,
          mateName: membership.displayName,
        })
        .from(match)
        .leftJoin(membership, eq(membership.id, match.opponentMembershipId))
        .where(eq(match.id, replay.id))
      if (!saved) throw new AppError('not_found', 'That match no longer exists.')
      if (saved.version !== replay.version) {
        // Same shape as the create response: without the list's `isOwn`.
        const { isOwn, ...current } = await getMatch(tx, viewer, replay.id)
        void isOwn
        return current
      }
      const opponentMember =
        saved.mateId !== null && saved.mateName !== null
          ? { membershipId: saved.mateId, displayName: saved.mateName }
          : null
      return { ...NO_MATCH_DETAILS, ...replay, note: saved.note, opponentMember }
    }

    await lockTeam(tx, viewer.teamId)
    await recheckMembership(tx, viewer, request.opponentMember)
    // FOR SHARE: a concurrent edit or archive waits, so the snapshot matches the checked deck.
    const [d] = isPathId(request.deckId)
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
    if (!d) throw notFound('deck')
    if (d.owner !== viewer.membershipId) {
      throw new AppError('forbidden', 'You can only log matches with your own decks.')
    }
    if (d.archivedAt) throw fieldError('deckId', 'deck_archived', 'This deck is archived.')

    const opponent = await resolveOpponent(tx, viewer.teamId, d.format, request.opponent)
    const opponentMember = await resolveOpponentMember(tx, viewer, request.opponentMember)

    const details = {
      platform: request.platform ?? null,
      playContext: request.playContext ?? null,
      playDraw: request.playDraw ?? null,
    }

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
        opponentMembershipId: opponentMember?.membershipId ?? null,
        ...details,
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
      opponentMember,
      ...details,
      loggedAt: row.loggedAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      version: row.version,
    }
    // Stored without the note and teammate, which a replay reads from the match row.
    const stored: Partial<Match> = { ...response }
    delete stored.note
    delete stored.opponentMember
    await tx.insert(idempotencyRecord).values({ ...claim, response: stored })
    return response
  })
}

/** Lock the viewer's own match for a write: 404 outside the team or non-UUID, 403 for a teammate's. */
async function lockOwnMatch(tx: Db, viewer: ResolvedMembership, id: string) {
  const [row] = isPathId(id)
    ? await tx
        .select({
          reporter: match.reporterMembershipId,
          format: match.format,
          version: match.version,
          opponentMember: match.opponentMembershipId,
        })
        .from(match)
        .where(and(eq(match.id, id), eq(match.teamId, viewer.teamId)))
        .for('update')
    : []
  if (!row) throw notFound('match')
  if (!canManageOwn(viewer, row.reporter)) {
    throw new AppError('forbidden', 'Only the member who logged this match can change it.')
  }
  return row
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
    await recheckMembership(tx, viewer)
    await lockOwnMatch(tx, viewer, id)
    await tx.delete(match).where(eq(match.id, id))
  })
}

/**
 * `PATCH /matches/:id`: the reporter replaces opponent, result, note, and teammate at the stored version
 * (BACKEND_ARCHITECTURE §7). Deck, format, own archetype, and logged-at time never change; the
 * opponent is checked against the match's recorded format. An omitted match detail keeps its value.
 * Game rows are replaced in the same transaction, and the row lock makes a concurrent edit at the
 * same version get `stale_edit`.
 */
export async function editMatch(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
  id: string,
  input: EditMatchRequest,
): Promise<ListedMatch> {
  return db.transaction(async (tx) => {
    await checkDetailsFlag(tx, viewer, input)
    await recheckMembership(tx, viewer, input.opponentMember)
    const row = await lockOwnMatch(tx, viewer, id)
    if (input.version !== row.version) {
      throw new AppError('stale_edit', 'This match changed since you opened it. Reload and retry.')
    }
    const checked = checkResult(toDomainResult(input.result))
    const opponent = await resolveOpponent(tx, viewer.teamId, row.format, input.opponent)
    const opponentMember = await resolveOpponentMember(
      tx,
      viewer,
      input.opponentMember,
      row.opponentMember,
    )

    await tx
      .update(match)
      .set({
        opponentStatus: opponent.kind,
        opponentArchetypeId: opponent.kind === 'known' ? opponent.archetype.id : null,
        entryMode: input.result.mode,
        outcome: checked.outcome,
        note: input.note ?? null,
        opponentMembershipId: opponentMember?.membershipId ?? null,
        // Drizzle skips an undefined value, so an omitted detail keeps what is stored.
        platform: input.platform,
        playContext: input.playContext,
        playDraw: input.playDraw,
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

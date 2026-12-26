import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { isPathId, type Format } from '../../shared/contracts/common'
import {
  DECK_FORMAT_LOCKED,
  DECK_HAS_MATCHES,
  type CreateDeckRequest,
  type Deck,
  type ListDecksResponse,
  type PatchDeckRequest,
} from '../../shared/contracts/decks'
import { archetype, deck, memberPreference } from '../db/schema/catalog'
import { idempotencyRecord, match } from '../db/schema/matches'
import { membership } from '../db/schema/team'
import type { Db, Tx } from '../db/types'
import { lockTeam, recheckMembership, type ResolvedMembership } from '../policies/membership'
import { canManageOwn } from '../policies/permissions'
import { AppError, fieldError, notFound } from '../utils/errors'
import { claimKey, hashRequest } from './idempotency'

/*
 * Decks (BACKEND_ARCHITECTURE §5, §8). Every query is scoped to the viewer's team; an id from
 * another team, or one that is not a UUID, is 404. Only the owner changes a deck, admins included.
 */

/** Postgres 18 reports a RESTRICT delete as 23001, earlier versions as 23503 (#133). */
const STILL_REFERENCED = new Set(['23001', '23503'])

/** Team decks with owner and archetype. A later `.where` replaces this one, so repeat the team. */
function deckRows(db: Db, teamId: string) {
  return db
    .select({
      id: deck.id,
      name: deck.name,
      format: deck.format,
      archetypeId: archetype.id,
      archetypeName: archetype.displayName,
      ownerId: membership.id,
      ownerName: membership.displayName,
      ownerStatus: membership.status,
      archivedAt: deck.archivedAt,
      version: deck.version,
      matchCount: db.$count(match, eq(match.deckId, deck.id)),
    })
    .from(deck)
    .innerJoin(archetype, eq(archetype.id, deck.archetypeId))
    .innerJoin(membership, eq(membership.id, deck.ownerMembershipId))
    .where(eq(deck.teamId, teamId))
    .$dynamic()
}
type DeckRow = Awaited<ReturnType<typeof deckRows>>[number]

const toDeck = (r: DeckRow): Deck => ({
  id: r.id,
  name: r.name,
  format: r.format as Format,
  archetype: { id: r.archetypeId, displayName: r.archetypeName },
  owner: { membershipId: r.ownerId, displayName: r.ownerName },
  archivedAt: r.archivedAt?.toISOString() ?? null,
  hasMatches: r.matchCount > 0,
  version: r.version,
})

async function readDeck(db: Db, teamId: string, id: string): Promise<Deck> {
  const [row] = await deckRows(db, teamId).where(and(eq(deck.teamId, teamId), eq(deck.id, id)))
  if (!row) throw notFound('deck')
  return toDeck(row)
}

/** `GET /decks`: the whole team's decks, archived and former members' included. */
export async function listDecks(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
): Promise<ListDecksResponse> {
  const rows = await deckRows(db, viewer.teamId).orderBy(asc(deck.name), asc(deck.id))
  return {
    decks: rows.map((r) => ({
      ...toDeck(r),
      owner: {
        membershipId: r.ownerId,
        displayName: r.ownerName,
        formerMember: r.ownerStatus === 'removed',
      },
      matchCount: r.matchCount,
    })),
  }
}

/** The archetype must be in the viewer's team and the deck's format. */
async function assertArchetype(db: Db, teamId: string, format: string, archetypeId: string) {
  const [found] = isPathId(archetypeId)
    ? await db
        .select({ id: archetype.id })
        .from(archetype)
        .where(
          and(
            eq(archetype.id, archetypeId),
            eq(archetype.teamId, teamId),
            eq(archetype.format, format),
          ),
        )
    : []
  if (!found) {
    throw fieldError(
      'archetypeId',
      'archetype_not_in_format',
      'Choose an archetype from this deck’s format.',
    )
  }
}

/**
 * `POST /decks`: owned by the caller, in the caller's team. With an `idempotencyKey`, a retry gets
 * the deck it already made, as it is now (404 once deleted). The record holds only the deck's id.
 */
export async function createDeck(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
  input: CreateDeckRequest,
): Promise<Deck> {
  const { idempotencyKey, ...request } = input
  const claim = idempotencyKey && {
    actorMembershipId: viewer.membershipId,
    operation: 'deck.create',
    key: idempotencyKey,
    requestHash: hashRequest(request),
  }
  return db.transaction(async (tx) => {
    await lockTeam(tx, viewer.teamId)
    await recheckMembership(tx, viewer)
    const previous = claim && (await claimKey(tx, claim, 'deck'))
    if (previous) return readDeck(tx, viewer.teamId, (previous as { id: string }).id)
    await assertArchetype(tx, viewer.teamId, input.format, input.archetypeId)
    const [row] = await tx
      .insert(deck)
      .values({
        teamId: viewer.teamId,
        ownerMembershipId: viewer.membershipId,
        name: input.name,
        format: input.format,
        archetypeId: input.archetypeId,
      })
      .returning({ id: deck.id })
    if (!row) throw new Error('deck insert returned no row')
    if (claim) await tx.insert(idempotencyRecord).values({ ...claim, response: { id: row.id } })
    return readDeck(tx, viewer.teamId, row.id)
  })
}

/**
 * Lock the viewer's membership, then their own deck, for a write: `access_removed` once they have
 * left the team, 404 outside the team, 403 for another member's.
 */
async function lockOwnDeck(tx: Tx, viewer: ResolvedMembership, id: string) {
  await recheckMembership(tx, viewer)
  const [row] = isPathId(id)
    ? await tx
        .select({
          owner: deck.ownerMembershipId,
          format: deck.format,
          archivedAt: deck.archivedAt,
          version: deck.version,
        })
        .from(deck)
        .where(and(eq(deck.id, id), eq(deck.teamId, viewer.teamId)))
        .for('update')
    : []
  if (!row) throw notFound('deck')
  if (!canManageOwn(viewer, row.owner)) {
    throw new AppError('forbidden', 'You can only change your own decks.')
  }
  return row
}

/** `PATCH /decks/:id`: an edit (name, archetype) or an archive change, at the current version. */
export async function patchDeck(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
  id: string,
  input: PatchDeckRequest,
): Promise<Deck> {
  return db.transaction(async (tx) => {
    const current = await lockOwnDeck(tx, viewer, id)
    if (input.version !== current.version) {
      throw new AppError('stale_edit', 'This deck changed since you opened it. Reload and retry.')
    }
    let changes
    if ('archived' in input) {
      // Archiving an archived deck keeps its original archive time.
      changes = { archivedAt: input.archived ? (current.archivedAt ?? sql`now()`) : null }
    } else {
      const format = input.format ?? current.format
      // The deck row is locked and match creation takes FOR SHARE on it, so no match sneaks in.
      if (format !== current.format && (await tx.$count(match, eq(match.deckId, id))) > 0) {
        const message = 'This deck has matches, so its format can no longer change.'
        throw fieldError('format', DECK_FORMAT_LOCKED, message)
      }
      await assertArchetype(tx, viewer.teamId, format, input.archetypeId)
      changes = { name: input.name, format, archetypeId: input.archetypeId }
    }
    await tx
      .update(deck)
      .set({ ...changes, version: sql`${deck.version} + 1`, updatedAt: sql`now()` })
      .where(eq(deck.id, id))
    return readDeck(tx, viewer.teamId, id)
  })
}

/** `DELETE /decks/:id`: only an unused deck; one with matches is kept for history (409 `in_use`). */
export async function deleteDeck(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
  id: string,
): Promise<void> {
  try {
    await db.transaction(async (tx) => {
      await lockOwnDeck(tx, viewer, id)
      await tx.delete(deck).where(eq(deck.id, id))
    })
  } catch (err) {
    const e = err as { code?: unknown; cause?: { code?: unknown } }
    if (STILL_REFERENCED.has(String(e.cause?.code ?? e.code))) {
      const message = 'This deck has matches, so it is kept for history. Archive it instead.'
      throw new AppError('in_use', message, {
        fieldErrors: { id: [{ code: DECK_HAS_MATCHES, message }] },
      })
    }
    throw err
  }
}

/** `PATCH /me/preferences`: the remembered deck must be the viewer's own active deck. */
export async function setLastDeck(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
  lastDeckId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    await recheckMembership(tx, viewer)
    // FOR SHARE: a concurrent delete or archive of this deck waits, so the check still holds.
    const [own] = isPathId(lastDeckId)
      ? await tx
          .select({ id: deck.id })
          .from(deck)
          .where(
            and(
              eq(deck.id, lastDeckId),
              eq(deck.teamId, viewer.teamId),
              eq(deck.ownerMembershipId, viewer.membershipId),
              isNull(deck.archivedAt),
            ),
          )
          .for('share')
      : []
    if (!own) {
      throw fieldError('lastDeckId', 'deck_not_available', 'Choose one of your active decks.')
    }
    await tx
      .insert(memberPreference)
      .values({ membershipId: viewer.membershipId, teamId: viewer.teamId, lastDeckId })
      .onConflictDoUpdate({
        target: memberPreference.membershipId,
        set: { lastDeckId, updatedAt: sql`now()` },
      })
  })
}

import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { alias } from 'drizzle-orm/pg-core'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { isPathId, type Format } from '../../shared/contracts/common'
import type { ListedMatch, MatchListPage, MatchListResponse } from '../../shared/contracts/matches'
import type { ReportFilters } from '../../shared/contracts/reports'
import { filteredMatches } from '../db/queries/filtered-matches'
import { archetype, deck } from '../db/schema/catalog'
import type { Db } from '../db/types'
import { game, match } from '../db/schema/matches'
import { membership } from '../db/schema/team'
import type { ResolvedMembership } from '../policies/membership'
import { AppError, notFound } from '../utils/errors'

/*
 * `GET /matches` (BACKEND_ARCHITECTURE §8): the report filters, newest first, keyset-paged on
 * (logged_at, id) so an insert between pages never repeats or skips an item. The cursor carries
 * Postgres's own text form of logged_at, so no microseconds are lost to a JavaScript Date.
 */

const PG_TIMESTAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?[+-]\d{2}(:\d{2})?$/
const cursorSchema = z.tuple([z.string().regex(PG_TIMESTAMP), z.uuid()])

type Cursor = { at: string; id: string }
const encodeCursor = (c: Cursor) => Buffer.from(JSON.stringify([c.at, c.id])).toString('base64url')

const invalidCursor = () => {
  const message = 'This page link is no longer valid. Reload the list.'
  return new AppError('validation_failed', message, {
    fieldErrors: { cursor: [{ code: 'invalid_cursor', message }] },
  })
}

function decodeCursor(raw: string): Cursor {
  let json: unknown
  try {
    json = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'))
  } catch {
    throw invalidCursor()
  }
  const parsed = cursorSchema.safeParse(json)
  if (!parsed.success) throw invalidCursor()
  const [at, id] = parsed.data
  return { at, id }
}

/** A well-shaped but impossible timestamp (month 13, Feb 30) fails Postgres's cast: still 422. */
const BAD_DATETIME = new Set(['22007', '22008'])

const opponentArchetype = alias(archetype, 'listed_opponent')
const opponentMembership = alias(membership, 'listed_opponent_member')

export async function listMatches(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
  filters: ReportFilters,
  page: MatchListPage,
): Promise<MatchListResponse> {
  const after = page.cursor === undefined ? undefined : decodeCursor(page.cursor)
  const fm = await filteredMatches(db, viewer, filters)
  const ids = await db
    .select({ id: fm.id, at: sql<string>`${fm.loggedAt}::text` })
    .from(fm)
    .where(after && sql`(${fm.loggedAt}, ${fm.id}) < (${after.at}::timestamptz, ${after.id}::uuid)`)
    .orderBy(desc(fm.loggedAt), desc(fm.id))
    .limit(page.limit + 1)
    .catch((err: unknown) => {
      const e = err as { code?: unknown; cause?: { code?: unknown } }
      throw after && BAD_DATETIME.has(String(e.cause?.code ?? e.code)) ? invalidCursor() : err
    })
  const pageIds = ids.slice(0, page.limit)
  const last = pageIds.at(-1)
  const nextCursor =
    ids.length > page.limit && last ? encodeCursor({ at: last.at, id: last.id }) : null
  if (pageIds.length === 0) return { items: [], nextCursor: null }

  const items = await loadMatches(
    db,
    viewer,
    pageIds.map((r) => r.id),
  )
  return { items, nextCursor }
}

/** `GET /matches/:id`: any match in the viewer's team. Another team's, missing, or non-UUID: 404. */
export async function getMatch(
  db: Db,
  viewer: ResolvedMembership,
  id: string,
): Promise<ListedMatch> {
  const [found] = isPathId(id) ? await loadMatches(db, viewer, [id]) : []
  if (!found) throw notFound('match')
  return found
}

/** The listed shape of the viewer's team's matches with these ids, in the order given. */
async function loadMatches(
  db: Db,
  viewer: ResolvedMembership,
  wanted: string[],
): Promise<ListedMatch[]> {
  const rows = await db
    .select({
      id: match.id,
      reporterId: membership.id,
      reporterName: membership.displayName,
      deckId: deck.id,
      deckName: deck.name,
      format: match.format,
      ownId: archetype.id,
      ownName: archetype.displayName,
      opponentId: opponentArchetype.id,
      opponentName: opponentArchetype.displayName,
      mode: match.entryMode,
      outcome: match.outcome,
      note: match.note,
      opponentMemberId: opponentMembership.id,
      opponentMemberName: opponentMembership.displayName,
      platform: match.platform,
      playContext: match.playContext,
      playDraw: match.playDraw,
      loggedAt: match.loggedAt,
      updatedAt: match.updatedAt,
      version: match.version,
    })
    .from(match)
    .innerJoin(membership, eq(membership.id, match.reporterMembershipId))
    .innerJoin(deck, eq(deck.id, match.deckId))
    .innerJoin(archetype, eq(archetype.id, match.ownArchetypeId))
    .leftJoin(opponentArchetype, eq(opponentArchetype.id, match.opponentArchetypeId))
    .leftJoin(opponentMembership, eq(opponentMembership.id, match.opponentMembershipId))
    .where(and(eq(match.teamId, viewer.teamId), inArray(match.id, wanted)))
  const gameRows = await db
    .select({ matchId: game.matchId, result: game.result })
    .from(game)
    .where(inArray(game.matchId, wanted))
    .orderBy(asc(game.matchId), asc(game.ordinal))
  const gamesOf = new Map<string, ListedMatch['outcome'][]>()
  for (const g of gameRows) {
    const list = gamesOf.get(g.matchId) ?? []
    list.push(g.result as ListedMatch['outcome'])
    gamesOf.set(g.matchId, list)
  }

  const byId = new Map(rows.map((r) => [r.id, r]))
  return wanted.flatMap((id): ListedMatch[] => {
    const r = byId.get(id)
    if (!r) return []
    return [
      {
        id: r.id,
        reporter: { membershipId: r.reporterId, displayName: r.reporterName },
        deck: { id: r.deckId, name: r.deckName },
        format: r.format as Format,
        ownArchetype: { id: r.ownId, displayName: r.ownName },
        opponent:
          r.opponentId !== null && r.opponentName !== null
            ? { kind: 'known', archetype: { id: r.opponentId, displayName: r.opponentName } }
            : { kind: 'unknown' },
        mode: r.mode as ListedMatch['mode'],
        games: gamesOf.get(id) ?? [],
        outcome: r.outcome as ListedMatch['outcome'],
        note: r.note,
        opponentMember:
          r.opponentMemberId !== null && r.opponentMemberName !== null
            ? { membershipId: r.opponentMemberId, displayName: r.opponentMemberName }
            : null,
        platform: r.platform as ListedMatch['platform'],
        playContext: r.playContext as ListedMatch['playContext'],
        playDraw: r.playDraw as ListedMatch['playDraw'],
        loggedAt: r.loggedAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
        version: r.version,
        isOwn: r.reporterId === viewer.membershipId,
      },
    ]
  })
}

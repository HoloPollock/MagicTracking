import { and, eq, isNull, sql, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { isPathId } from '../../../shared/contracts/common'
import type { ReportFilters } from '../../../shared/contracts/reports'
import type { ResolvedMembership } from '../../policies/membership'
import { requireFlag } from '../../services/flags'
import { AppError, notFound } from '../../utils/errors'
import { archetype, deck } from '../schema/catalog'
import { match } from '../schema/matches'
import { season } from '../schema/seasons'
import { membership, team } from '../schema/team'
import type { Db } from '../types'
import { seasonLastDay } from './season-last-day'

/*
 * The one filtered-match query behind every report (BACKEND_ARCHITECTURE §9). One row per stored
 * match (games are never joined, so a three-game match counts once), with both archetypes
 * resolved to their canonical reporting group. Former members and archived decks stay in.
 */

const ownArchetype = alias(archetype, 'own_archetype')
const opponentArchetype = alias(archetype, 'opponent_archetype')

const notInTeam = (what: 'archetype' | 'player' | 'deck' | 'season') =>
  what === 'deck' ? notFound('deck') : new AppError('not_found', `That ${what} does not exist.`)

/** A filter's id must exist in the viewer's team; a non-UUID cannot, so it is 404 without a query. */
function need<T>(what: Parameters<typeof notInTeam>[0], row: T | undefined): T {
  if (row === undefined) throw notInTeam(what)
  return row
}

const detailIs = (column: typeof match.platform | typeof match.playContext, value: string) =>
  value === 'not_set' ? isNull(column) : eq(column, value)

/** Validate the filters against the viewer's team and turn them into WHERE conditions. */
async function matchConditions(
  db: Db,
  viewer: ResolvedMembership,
  filters: ReportFilters,
): Promise<SQL[]> {
  const { teamId } = viewer
  // Here, not in the four services, so no report can miss it; and before any other 404.
  if (filters.season !== undefined) await requireFlag(db, viewer, 'seasons')
  if (filters.platform !== undefined || filters.context !== undefined) {
    await requireFlag(db, viewer, 'matchDetails')
  }
  const lookup = async <T>(id: string, read: () => Promise<T[]>) =>
    isPathId(id) ? (await read())[0] : undefined
  const groupOf = async (id: string) =>
    need(
      'archetype',
      await lookup(id, () =>
        db
          .select({ group: archetype.canonicalId })
          .from(archetype)
          .where(and(eq(archetype.id, id), eq(archetype.teamId, teamId))),
      ),
    ).group

  const where: SQL[] = [eq(match.teamId, teamId)]
  if (filters.view === 'my') where.push(eq(match.reporterMembershipId, viewer.membershipId))
  const {
    player,
    deck: deckId,
    ownArchetype: own,
    opponentArchetype: opponent,
    season: seasonId,
    platform,
    context,
  } = filters
  if (player !== undefined) {
    need(
      'player',
      await lookup(player, () =>
        db
          .select({ id: membership.id })
          .from(membership)
          .where(and(eq(membership.id, player), eq(membership.teamId, teamId))),
      ),
    )
    where.push(eq(match.reporterMembershipId, player))
  }
  if (filters.format !== undefined) where.push(eq(match.format, filters.format))
  if (deckId !== undefined) {
    need(
      'deck',
      await lookup(deckId, () =>
        db
          .select({ id: deck.id })
          .from(deck)
          .where(and(eq(deck.id, deckId), eq(deck.teamId, teamId))),
      ),
    )
    where.push(eq(match.deckId, deckId))
  }
  if (seasonId !== undefined) {
    const seasons = db
      .select({
        id: season.id,
        format: season.format,
        startsOn: season.startsOn,
        lastDay: seasonLastDay.as('last_day'),
        timeZone: team.timeZone,
      })
      .from(season)
      .innerJoin(team, eq(team.id, season.teamId))
      .where(eq(season.teamId, teamId))
      .as('s')
    const s = need(
      'season',
      await lookup(seasonId, () => db.select().from(seasons).where(eq(seasons.id, seasonId))),
    )
    const day = sql`(${match.loggedAt} at time zone ${s.timeZone})::date`
    where.push(eq(match.format, s.format), sql`${day} >= ${s.startsOn}`)
    if (s.lastDay !== null) where.push(sql`${day} <= ${s.lastDay}`)
  }
  if (platform !== undefined) where.push(detailIs(match.platform, platform))
  if (context !== undefined) where.push(detailIs(match.playContext, context))
  if (own !== undefined) where.push(eq(ownArchetype.canonicalId, await groupOf(own)))
  if (opponent === 'unknown') where.push(isNull(match.opponentArchetypeId))
  else if (opponent !== undefined) {
    where.push(eq(opponentArchetype.canonicalId, await groupOf(opponent)))
  }
  return where
}

/**
 * The filtered matches as a subquery `fm`: one row per stored match with its reporter, deck,
 * outcome, both canonical archetype groups (`opponentGroup` is null for Unknown), and whether the
 * opponent was a teammate (#411).
 * Validates every referenced id against the viewer's team first.
 */
export async function filteredMatches(db: Db, viewer: ResolvedMembership, filters: ReportFilters) {
  const where = await matchConditions(db, viewer, filters)
  return db
    .select({
      id: match.id,
      reporterId: match.reporterMembershipId,
      deckId: match.deckId,
      outcome: match.outcome,
      loggedAt: match.loggedAt,
      ownGroup: sql<string>`${ownArchetype.canonicalId}`.as('own_group'),
      opponentGroup: sql<string | null>`${opponentArchetype.canonicalId}`.as('opponent_group'),
      teammate: sql<boolean>`${match.opponentMembershipId} is not null`.as('teammate'),
    })
    .from(match)
    .innerJoin(ownArchetype, eq(ownArchetype.id, match.ownArchetypeId))
    .leftJoin(opponentArchetype, eq(opponentArchetype.id, match.opponentArchetypeId))
    .where(and(...where))
    .as('fm')
}
export type FilteredMatches = Awaited<ReturnType<typeof filteredMatches>>

/** W, L, D counts over `fm` (match outcomes, never game rows). */
export const outcomeCounts = (fm: FilteredMatches) => ({
  wins: sql<number>`count(*) filter (where ${fm.outcome} = 'W')`.mapWith(Number),
  losses: sql<number>`count(*) filter (where ${fm.outcome} = 'L')`.mapWith(Number),
  draws: sql<number>`count(*) filter (where ${fm.outcome} = 'D')`.mapWith(Number),
})

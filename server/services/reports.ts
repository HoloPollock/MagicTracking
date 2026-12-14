import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import type {
  MatchupGroup,
  MatchupRow,
  MatchupsResponse,
  PlayersQuery,
  PlayersResponse,
  RecordSummary,
  ReportFilters,
  SummaryResponse,
} from '../../shared/contracts/reports'
import type { Format } from '../../shared/contracts/common'
import { summarizeRecord } from '../../shared/domain/record-summary'
import { filteredMatches, outcomeCounts } from '../db/queries/filtered-matches'
import { archetype, deck } from '../db/schema/catalog'
import { membership } from '../db/schema/team'
import type { ResolvedMembership } from '../policies/membership'

/** `GET /reports/summary`: W–L–D, sample sizes, win rate, and Wilson interval for the filters. */
export async function readSummary(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
  filters: ReportFilters,
): Promise<SummaryResponse> {
  const fm = await filteredMatches(db, viewer, filters)
  const [counts] = await db.select(outcomeCounts(fm)).from(fm)
  return summarizeRecord(counts ?? { wins: 0, losses: 0, draws: 0 }) as SummaryResponse
}

/** Most matches first, then name, then id: a plain comparison, so the order never varies. */
const byTotalThenName = <T extends { total: number; label: string; id: string }>(a: T, b: T) =>
  b.total - a.total ||
  (a.label < b.label ? -1 : a.label > b.label ? 1 : 0) ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** Counts and rate, without the interval (matchup cells never carry one). */
function rowCounts(c: { wins: number; losses: number; draws: number }) {
  const { wins, losses, draws, total, decisive, winRate } = summarizeRecord(c)
  return { wins, losses, draws, total, decisive, winRate }
}

/** `GET /reports/matchups`: one row per deck, own archetype group, or opponent group. */
export async function readMatchups(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
  filters: ReportFilters,
  groupBy: MatchupGroup,
): Promise<MatchupsResponse> {
  const fm = await filteredMatches(db, viewer, filters)
  type Counts = { wins: number; losses: number; draws: number }
  let groups: { group: MatchupRow['group']; label: string; id: string; counts: Counts }[]
  if (groupBy === 'deck') {
    const rows = await db
      .select({ id: deck.id, name: deck.name, format: deck.format, ...outcomeCounts(fm) })
      .from(fm)
      .innerJoin(deck, eq(deck.id, fm.deckId))
      .groupBy(deck.id, deck.name, deck.format)
    groups = rows.map(({ id, name, format, ...c }) => ({
      group: { kind: 'deck', id, name, format: format as Format },
      label: name,
      id,
      counts: c,
    }))
  } else {
    const key = groupBy === 'ownArchetype' ? fm.ownGroup : fm.opponentGroup
    const rows = await db
      .select({
        id: archetype.id,
        displayName: archetype.displayName,
        format: archetype.format,
        ...outcomeCounts(fm),
      })
      .from(fm)
      .leftJoin(archetype, eq(archetype.id, key))
      .groupBy(archetype.id, archetype.displayName, archetype.format)
    groups = rows.map(({ id, displayName, format, ...c }) =>
      id === null || displayName === null || format === null
        ? { group: { kind: 'unknown' }, label: 'Unknown', id: '', counts: c }
        : {
            group: { kind: 'archetype', id, displayName, format: format as Format },
            label: displayName,
            id,
            counts: c,
          },
    )
  }
  return {
    groupBy,
    rows: groups
      .map((g) => ({ ...g, ...rowCounts(g.counts) }))
      .sort(byTotalThenName)
      .map(({ group, wins, losses, draws, total, decisive, winRate }) => ({
        group,
        wins,
        losses,
        draws,
        total,
        decisive,
        winRate,
      })),
  }
}

/** `GET /reports/players`: the team view, one row per reporting player with the full summary. */
export async function readPlayers(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
  filters: PlayersQuery,
): Promise<PlayersResponse> {
  const fm = await filteredMatches(db, viewer, { ...filters, view: 'team' })
  const rows = await db
    .select({
      membershipId: membership.id,
      displayName: membership.displayName,
      status: membership.status,
      ...outcomeCounts(fm),
    })
    .from(fm)
    .innerJoin(membership, eq(membership.id, fm.reporterId))
    .groupBy(membership.id, membership.displayName, membership.status)
  return {
    rows: rows
      .map(({ membershipId, displayName, status, ...c }) => {
        const summary = summarizeRecord(c) as RecordSummary
        const player = { membershipId, displayName, formerMember: status === 'removed' }
        return { player, summary, label: displayName, id: membershipId, total: summary.total }
      })
      .sort(byTotalThenName)
      .map(({ player, summary }) => ({ player, summary })),
  }
}

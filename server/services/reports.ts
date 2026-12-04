import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { ReportFilters, SummaryResponse } from '../../shared/contracts/reports'
import { summarizeRecord } from '../../shared/domain/record-summary'
import { filteredMatches, outcomeCounts } from '../db/queries/filtered-matches'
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

import { z } from 'zod'
import { formatSchema, idSchema } from './common'

const count = z.number().int().nonnegative()
const rate = z.number().min(0).max(1)
const counts = { wins: count, losses: count, draws: count, total: count, decisive: count }

/**
 * `GET /reports/summary`: the output of `summarizeRecord` (#29). Rate and both bounds are all
 * numbers in [0, 1], or all null when there are no decisive matches (never 0%).
 */
export const summaryResponseSchema = z.union([
  z.strictObject({ ...counts, winRate: rate, ciLower: rate, ciUpper: rate }),
  z.strictObject({ ...counts, winRate: z.null(), ciLower: z.null(), ciUpper: z.null() }),
])
export type SummaryResponse = z.infer<typeof summaryResponseSchema>

/**
 * Filters shared by every report (BACKEND_ARCHITECTURE §9; PRODUCT_DESIGN §8). `view=my` is the
 * signed-in player's own matches; `team` is everyone's, optionally one `player` (a membership id,
 * former members included). Archetype filters match the canonical reporting group, so filtering
 * by a merged alias or its target gives the same result; `opponentArchetype=unknown` selects the
 * Unknown bucket. Every id must belong to the viewer's team (404 otherwise).
 */
const reportFilterFields = z.object({
  view: z.enum(['my', 'team']).default('my'),
  player: idSchema.optional(),
  format: formatSchema.optional(),
  deck: idSchema.optional(),
  ownArchetype: idSchema.optional(),
  opponentArchetype: z.union([z.literal('unknown'), idSchema]).optional(),
})
export const reportFiltersSchema = reportFilterFields.refine(
  (f) => f.view === 'team' || f.player === undefined,
  { path: ['player'], message: 'A player filter needs the team view.' },
)
export type ReportFilters = z.infer<typeof reportFiltersSchema>

/** `GET /reports/matchups?groupBy=`: the allowlisted groupings (422 for anything else). */
export const MATCHUP_GROUPS = ['deck', 'ownArchetype', 'opponentArchetype'] as const
export const matchupsQuerySchema = z.object({ groupBy: z.enum(MATCHUP_GROUPS) })
export type MatchupGroup = (typeof MATCHUP_GROUPS)[number]

/**
 * One matchup row: counts and win rate (null with no decisive matches), but no interval: the
 * interval is for player and team summaries only (BACKEND_ARCHITECTURE §9). Archetype groups are
 * canonical entries; Unknown opponents are their own row.
 */
export const matchupRowSchema = z.strictObject({
  group: z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('deck'),
      id: idSchema,
      name: z.string(),
      format: formatSchema,
    }),
    z.strictObject({
      kind: z.literal('archetype'),
      id: idSchema,
      displayName: z.string(),
      format: formatSchema,
    }),
    z.strictObject({ kind: z.literal('unknown') }),
  ]),
  ...counts,
  winRate: rate.nullable(),
})
export type MatchupRow = z.infer<typeof matchupRowSchema>

/** Rows sorted by total matches, most first, then by name, then id (stable). */
export const matchupsResponseSchema = z.strictObject({
  groupBy: z.enum(MATCHUP_GROUPS),
  rows: z.array(matchupRowSchema),
})
export type MatchupsResponse = z.infer<typeof matchupsResponseSchema>

/** `GET /reports/players` filters: always the team view, so there is no `view` (it is ignored). */
export const playersQuerySchema = reportFilterFields.omit({ view: true })
export type PlayersQuery = z.infer<typeof playersQuerySchema>

/**
 * `GET /reports/players`: the team view, one row per player with matches under the filters,
 * former members included and flagged; each row carries the full summary with its interval.
 */
export const playersResponseSchema = z.strictObject({
  rows: z.array(
    z.strictObject({
      player: z.strictObject({
        membershipId: idSchema,
        displayName: z.string(),
        formerMember: z.boolean(),
      }),
      summary: summaryResponseSchema,
    }),
  ),
})
export type PlayersResponse = z.infer<typeof playersResponseSchema>

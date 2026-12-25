import { z } from 'zod'
import { formatSchema, idSchema, platformSchema, playContextSchema } from './common'

const count = z.number().int().nonnegative()
const rate = z.number().min(0).max(1)
const counts = { wins: count, losses: count, draws: count, total: count, decisive: count }

/**
 * Team-view reports leave out matches against a teammate unless `includeTeammateGames` is on
 * (#411). This is how many were left out: 0 with the switch on and in the My view.
 */
const excluded = { excludedTeammateGames: count }

/**
 * The output of `summarizeRecord` (#29). Rate and both bounds are all numbers in [0, 1], or all
 * null when there are no decisive matches (never 0%).
 */
const decided = z.strictObject({ ...counts, winRate: rate, ciLower: rate, ciUpper: rate })
const undecided = z.strictObject({
  ...counts,
  winRate: z.null(),
  ciLower: z.null(),
  ciUpper: z.null(),
})
export const recordSummarySchema = z.union([decided, undecided])
export type RecordSummary = z.infer<typeof recordSummarySchema>

/** `GET /reports/summary`: one record summary plus the excluded teammate-game count. */
export const summaryResponseSchema = z.union([decided.extend(excluded), undecided.extend(excluded)])
export type SummaryResponse = z.infer<typeof summaryResponseSchema>

/**
 * Filters shared by every report (BACKEND_ARCHITECTURE §9; PRODUCT_DESIGN §8). `view=my` is the
 * signed-in player's own matches; `team` is everyone's, optionally one `player` (a membership id,
 * former members included). Archetype filters match the canonical reporting group, so filtering
 * by a merged alias or its target gives the same result; `opponentArchetype=unknown` selects the
 * Unknown bucket. `season` keeps matches in that season's format whose logged-at date, in the
 * team's timezone, is in the season; with another `format` nothing matches. `platform` and
 * `context` match the recorded detail; `not_set` selects matches where it wasn't recorded. Every id
 * must belong to the viewer's team (404 otherwise).
 */
const reportFilterFields = z.object({
  view: z.enum(['my', 'team']).default('my'),
  player: idSchema.optional(),
  format: formatSchema.optional(),
  deck: idSchema.optional(),
  ownArchetype: idSchema.optional(),
  opponentArchetype: z.union([z.literal('unknown'), idSchema]).optional(),
  season: idSchema.optional(),
  platform: z.union([z.literal('not_set'), platformSchema]).optional(),
  context: z.union([z.literal('not_set'), playContextSchema]).optional(),
})
export const reportFiltersSchema = reportFilterFields.refine(
  (f) => f.view === 'team' || f.player === undefined,
  { path: ['player'], message: 'A player filter needs the team view.' },
)
export type ReportFilters = z.infer<typeof reportFiltersSchema>

/**
 * `includeTeammateGames=true|false` (default false) on `/reports/summary`, `/reports/matchups`, and
 * `/reports/players`. It only changes the team view: My reports always count every own match, and
 * the match list is never filtered by it. Kept out of `reportFiltersSchema` because it is a
 * boolean, not a filter on which matches the list shows.
 */
export const teammateGamesQuerySchema = z.object({
  includeTeammateGames: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .default(false),
})
export type TeammateGamesQuery = z.infer<typeof teammateGamesQuerySchema>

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
  ...excluded,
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
      summary: recordSummarySchema,
    }),
  ),
  ...excluded,
})
export type PlayersResponse = z.infer<typeof playersResponseSchema>

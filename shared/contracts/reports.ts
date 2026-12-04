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
export const reportFiltersSchema = z
  .object({
    view: z.enum(['my', 'team']).default('my'),
    player: idSchema.optional(),
    format: formatSchema.optional(),
    deck: idSchema.optional(),
    ownArchetype: idSchema.optional(),
    opponentArchetype: z.union([z.literal('unknown'), idSchema]).optional(),
  })
  .refine((f) => f.view === 'team' || f.player === undefined, {
    path: ['player'],
    message: 'A player filter needs the team view.',
  })
export type ReportFilters = z.infer<typeof reportFiltersSchema>

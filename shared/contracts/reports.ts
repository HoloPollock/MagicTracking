import { z } from 'zod'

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

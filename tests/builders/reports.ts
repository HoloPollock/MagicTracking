import {
  matchupRowSchema,
  matchupsResponseSchema,
  playersResponseSchema,
  summaryResponseSchema,
  type MatchupRow,
  type MatchupsResponse,
  type PlayersResponse,
  type SummaryResponse,
} from '../../shared/contracts/reports'
import { summarizeRecord, type RecordCounts } from '../../shared/domain/record-summary'

type PlayerRow = PlayersResponse['rows'][number]

/**
 * The server's own arithmetic, so a test gives only wins, losses, and draws. Anything else is
 * passed on for the contract to refuse.
 */
const record = ({ wins = 0, losses = 0, draws = 0, ...unknown }: Partial<RecordCounts>) => ({
  ...summarizeRecord({ wins, losses, draws }),
  ...unknown,
})

/** `GET /reports/summary`: no matches unless `over` counts some. */
export const buildSummary = ({
  excludedTeammateGames = 0,
  ...counts
}: Partial<RecordCounts & Pick<SummaryResponse, 'excludedTeammateGames'>> = {}): SummaryResponse =>
  summaryResponseSchema.parse({ ...record(counts), excludedTeammateGames })

/** One row of `GET /reports/matchups`: the Unknown bucket unless `group` names another. */
export function buildMatchupRow({
  group = { kind: 'unknown' },
  ...counts
}: Partial<RecordCounts & Pick<MatchupRow, 'group'>> = {}): MatchupRow {
  // A row has no interval (BACKEND_ARCHITECTURE §9).
  const row: Partial<ReturnType<typeof record>> = record(counts)
  delete row.ciLower
  delete row.ciUpper
  return matchupRowSchema.parse({ group, ...row })
}

/** `GET /reports/matchups`: no rows. */
export const buildMatchups = (over: Partial<MatchupsResponse> = {}): MatchupsResponse =>
  matchupsResponseSchema.parse({
    groupBy: 'deck',
    rows: [],
    excludedTeammateGames: 0,
    ...over,
  } satisfies MatchupsResponse)

/** One row of `GET /reports/players`: an active member with no matches. */
export const buildPlayerRow = ({
  player,
  ...counts
}: Partial<RecordCounts> & { player?: Partial<PlayerRow['player']> } = {}): PlayerRow =>
  playersResponseSchema.shape.rows.element.parse({
    player: {
      membershipId: '11111111-1111-4111-8111-111111111111',
      displayName: 'Sam',
      formerMember: false,
      ...player,
    },
    summary: record(counts),
  })

/** `GET /reports/players`: no rows. */
export const buildPlayers = (over: Partial<PlayersResponse> = {}): PlayersResponse =>
  playersResponseSchema.parse({
    rows: [],
    excludedTeammateGames: 0,
    ...over,
  } satisfies PlayersResponse)

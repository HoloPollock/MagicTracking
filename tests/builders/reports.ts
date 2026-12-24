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

const record = ({ wins = 0, losses = 0, draws = 0, ...unknown }: Partial<RecordCounts>) => ({
  ...summarizeRecord({ wins, losses, draws }),
  ...unknown,
})

export const buildSummary = ({
  excludedTeammateGames = 0,
  ...counts
}: Partial<RecordCounts & Pick<SummaryResponse, 'excludedTeammateGames'>> = {}): SummaryResponse =>
  summaryResponseSchema.parse({ ...record(counts), excludedTeammateGames })

export function buildMatchupRow({
  group = { kind: 'unknown' },
  ...counts
}: Partial<RecordCounts & Pick<MatchupRow, 'group'>> = {}): MatchupRow {
  const row: Partial<ReturnType<typeof record>> = record(counts)
  delete row.ciLower
  delete row.ciUpper
  return matchupRowSchema.parse({ group, ...row })
}

export const buildMatchups = (over: Partial<MatchupsResponse> = {}): MatchupsResponse =>
  matchupsResponseSchema.parse({
    groupBy: 'deck',
    rows: [],
    excludedTeammateGames: 0,
    ...over,
  } satisfies MatchupsResponse)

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

export const buildPlayers = (over: Partial<PlayersResponse> = {}): PlayersResponse =>
  playersResponseSchema.parse({
    rows: [],
    excludedTeammateGames: 0,
    ...over,
  } satisfies PlayersResponse)

import { joinResponseSchema, type JoinResponse } from '../../shared/contracts/access'
import {
  teamsResponseSchema,
  teamSummarySchema,
  type TeamsResponse,
  type TeamSummary,
} from '../../shared/contracts/teams'
import { buildFlags, type FlagOverrides } from './bootstrap'

export const TEAM_ID = '00000000-0000-4000-8000-0000000000aa'

export const buildTeam = (over: Partial<TeamSummary> = {}): TeamSummary =>
  teamSummarySchema.parse({
    teamId: TEAM_ID,
    name: 'Test Team',
    role: 'member',
    displayName: 'Sam',
    ...over,
  } satisfies TeamSummary)

export const buildTeams = ({
  flags,
  ...over
}: Partial<Omit<TeamsResponse, 'flags'>> & { flags?: FlagOverrides } = {}): TeamsResponse =>
  teamsResponseSchema.parse({
    teams: [buildTeam()],
    flags: buildFlags(flags),
    removedFrom: null,
    ...over,
  } satisfies TeamsResponse)

export function buildJoin(
  outcome: JoinResponse['outcome'] = 'joined',
  { teamId = TEAM_ID, teamName = 'Team Thursday' } = {},
): JoinResponse {
  switch (outcome) {
    case 'joined':
    case 'already_member':
      return joinResponseSchema.parse({ outcome, teamId, teamName })
    case 'access_removed':
      return joinResponseSchema.parse({ outcome, teamName })
    default:
      return joinResponseSchema.parse({ outcome })
  }
}

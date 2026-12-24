import { joinResponseSchema, type JoinResponse } from '../../shared/contracts/access'
import {
  teamsResponseSchema,
  teamSummarySchema,
  type TeamsResponse,
  type TeamSummary,
} from '../../shared/contracts/teams'
import { buildFlags, type FlagOverrides } from './bootstrap'

export const TEAM_ID = '00000000-0000-4000-8000-0000000000aa'

/** One of the caller's teams, as `GET /teams` lists it and `POST /teams` returns it. */
export const buildTeam = (over: Partial<TeamSummary> = {}): TeamSummary =>
  teamSummarySchema.parse({
    teamId: TEAM_ID,
    name: 'Test Team',
    role: 'member',
    displayName: 'Sam',
    ...over,
  } satisfies TeamSummary)

/** `GET /teams`: one team, with every flag off unless `flags` turns it on. */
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

/** `POST /join` with this outcome; each one carries only the team fields the contract gives it. */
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

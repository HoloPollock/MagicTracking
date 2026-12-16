import { z } from 'zod'
import { flagsSchema, roleSchema } from './bootstrap'
import { idSchema, memberNameSchema, nameSchema } from './common'

/** The teams a user may have created and still belong to; leaving one frees a slot (MULTI_TEAM §1). */
export const CREATED_TEAMS_MAX = 3

/** A team named with `POST /teams`; the first-admin CLI allows longer names (`TEAM_NAME_MAX`). */
export const NEW_TEAM_NAME_MAX = 40

/** One of the caller's own active memberships. Nothing about other members. */
export const teamSummarySchema = z.strictObject({
  teamId: idSchema,
  name: z.string(),
  role: roleSchema,
  displayName: z.string(),
})
export type TeamSummary = z.infer<typeof teamSummarySchema>

/**
 * `GET /api/v1/teams`: the caller's active memberships (empty with none, never an error), plus the
 * global flags, so a user with no team can read `multiTeam` (MULTI_TEAM §7).
 * `removedFrom` names the team of their most recent membership when none is active and it was
 * removed (or left), so the no-team page can say so (MULTI_TEAM §8); otherwise `null`. Only the
 * team's name: never its members, IDs, or counts.
 */
export const teamsResponseSchema = z.strictObject({
  teams: z.array(teamSummarySchema),
  flags: flagsSchema,
  // shortcut: a missing field parses as null so frontend test mocks written before #477 still
  // parse; the server always sends it. Drop the default once those mocks include it.
  removedFrom: z.strictObject({ teamName: z.string() }).nullable().default(null),
})
export type TeamsResponse = z.infer<typeof teamsResponseSchema>

/**
 * `POST /api/v1/teams` (behind `multiTeam`): the caller becomes its admin under `displayName`.
 * Names are not unique. 201 with the new team; 409 `team_limit_reached` at the cap.
 */
export const createTeamRequestSchema = z.strictObject({
  name: nameSchema(NEW_TEAM_NAME_MAX),
  displayName: memberNameSchema,
})
export type CreateTeamRequest = z.infer<typeof createTeamRequestSchema>
export const createTeamResponseSchema = teamSummarySchema

/*
 * `DELETE /api/v1/teams/:teamId/me` (behind `multiTeam`): leave the team; no body, 204. The caller
 * stays signed in. The last active admin of a team with other active members gets 422
 * `validation_failed` with a `LAST_ADMIN` field error on `body`; they promote someone first.
 */

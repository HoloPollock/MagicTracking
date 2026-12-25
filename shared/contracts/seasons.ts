import { z } from 'zod'
import { formatSchema, idSchema, nameSchema, textSchema, versionSchema } from './common'

export const SEASON_NAME_MAX = 40

/** Field error on `startsOn` or `endsOn`, whichever has to change: the dates meet another season. */
export const SEASON_OVERLAP = 'season_overlap'
/** Field error on `body` when a season is added before the team has a timezone. */
export const TIME_ZONE_REQUIRED = 'time_zone_required'
/** Field error on `timeZone`: not one of the database's own timezone names. */
export const TIME_ZONE_UNKNOWN = 'time_zone_unknown'

/** A calendar day in the team's timezone, `YYYY-MM-DD`. Postgres has no year 0. */
const daySchema = z.iso.date().refine((day) => day >= '0001-01-01', 'Enter a valid date.')

const endsAfterStart = (s: { startsOn: string; endsOn?: string | null | undefined }) =>
  !s.endsOn || s.endsOn >= s.startsOn
const endsBeforeStart = {
  path: ['endsOn'],
  message: 'The last day can’t be before the first day.',
}

/** `POST /seasons` (admins). No `endsOn`, or `null`: open until the next season in the format starts. */
export const createSeasonRequestSchema = z
  .strictObject({
    format: formatSchema,
    name: nameSchema(SEASON_NAME_MAX),
    startsOn: daySchema,
    endsOn: daySchema.nullish(),
  })
  .refine(endsAfterStart, endsBeforeStart)
export type CreateSeasonRequest = z.infer<typeof createSeasonRequestSchema>

/**
 * `PATCH /seasons/:id` (admins): the complete name and dates, plus the version they were based on.
 * `endsOn` must be sent, so leaving it out can't reopen a season. The format never changes.
 */
export const editSeasonRequestSchema = z
  .strictObject({
    name: nameSchema(SEASON_NAME_MAX),
    startsOn: daySchema,
    endsOn: daySchema.nullable(),
    version: versionSchema,
  })
  .refine(endsAfterStart, endsBeforeStart)
export type EditSeasonRequest = z.infer<typeof editSeasonRequestSchema>

/** `DELETE /seasons/:id` (admins), as a JSON body; 204. No match is changed or deleted. */
export const deleteSeasonRequestSchema = z.strictObject({ version: versionSchema })
export type DeleteSeasonRequest = z.infer<typeof deleteSeasonRequestSchema>

export const seasonSchema = z.strictObject({
  id: idSchema,
  format: formatSchema,
  name: z.string(),
  startsOn: z.iso.date(),
  /** The last day an admin set, or null. */
  endsOn: z.iso.date().nullable(),
  /** The real last day: `endsOn` or the day before the format's next season, if either; else null. */
  lastDay: z.iso.date().nullable(),
  /** Against today in the team's timezone. */
  status: z.enum(['upcoming', 'running', 'ended']),
  version: versionSchema,
})
export type Season = z.infer<typeof seasonSchema>

/** `POST /seasons` (201) and `PATCH /seasons/:id`. Another season's `lastDay` may have moved too. */
export const seasonResponseSchema = seasonSchema

const timeZoneSchema = textSchema.min(1).max(64)

/** `GET /seasons`, for any member. `timeZone` is null until an admin chooses one. */
export const listSeasonsResponseSchema = z.strictObject({
  timeZone: timeZoneSchema.nullable(),
  seasons: z.array(seasonSchema),
})
export type ListSeasonsResponse = z.infer<typeof listSeasonsResponseSchema>

/**
 * `PUT /time-zone` (admins), such as `America/Vancouver`; answers with the same shape. The server
 * also requires a name in `pg_timezone_names`, because Postgres accepts made-up ones like `FOO+5`.
 */
export const timeZoneSettingSchema = z.strictObject({ timeZone: timeZoneSchema })
export type TimeZoneSetting = z.infer<typeof timeZoneSettingSchema>

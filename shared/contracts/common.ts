import { z } from 'zod'

/** Opaque server-issued ID. Clients never construct IDs. */
export const idSchema = z.string().min(1).max(64)

/**
 * A row id taken from a URL path or filter: the 8-4-4-4-12 hex form of a Postgres `uuid`. Anything
 * else cannot name a row, so services answer it like a missing id (404) without querying.
 */
export const pathIdSchema = z.guid()
export const isPathId = (id: string) => pathIdSchema.safeParse(id).success

export const FORMATS = { modern: 'Modern', standard: 'Standard', pioneer: 'Pioneer' } as const
export const formatSchema = z.enum(['modern', 'standard', 'pioneer'])
export type Format = z.infer<typeof formatSchema>

/** Optional match details (PRODUCT_DESIGN §2 P0.5): each key is stored and sent, its label shown. */
export const PLATFORMS = {
  paper: 'Paper',
  magic_online: 'Magic Online',
  magic_arena: 'Magic Arena',
} as const
export const PLAY_CONTEXTS = {
  testing: 'Testing',
  league_or_ladder: 'League or ladder',
  tournament: 'Tournament',
} as const
/** Who started game one. */
export const PLAY_DRAW = { play: 'On the play', draw: 'On the draw' } as const
const keysOf = <K extends string>(labels: Record<K, string>) => Object.keys(labels) as K[]
export const platformSchema = z.enum(keysOf(PLATFORMS))
export const playContextSchema = z.enum(keysOf(PLAY_CONTEXTS))
export const playDrawSchema = z.enum(keysOf(PLAY_DRAW))

/** One completed game, or a match-only outcome. */
export const resultSchema = z.enum(['W', 'L', 'D'])

/** Optimistic-concurrency version carried by editable records. */
export const versionSchema = z.number().int().nonnegative()

export const timestampSchema = z.iso.datetime({ offset: true })

/** Free text from a client. Postgres text can't hold a NUL character, so it is refused here (#674). */
export const textSchema = z
  .string()
  .refine((text) => !text.includes('\0'), 'Remove the hidden character that can’t be saved.')

/** A trimmed, non-empty display name of at most `max` characters. */
export const nameSchema = (max: number) => textSchema.trim().min(1).max(max)

/** A member's own display name: given on join, editable by that member (#222). */
export const MEMBER_NAME_MAX = 40
export const memberNameSchema = nameSchema(MEMBER_NAME_MAX)

/** The team's name, set once by the first-admin CLI (#262). */
export const TEAM_NAME_MAX = 60
export const teamNameSchema = nameSchema(TEAM_NAME_MAX)

export const memberRefSchema = z.strictObject({ membershipId: idSchema, displayName: z.string() })

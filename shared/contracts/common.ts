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

/** One completed game, or a match-only outcome. */
export const resultSchema = z.enum(['W', 'L', 'D'])

/** Optimistic-concurrency version carried by editable records. */
export const versionSchema = z.number().int().nonnegative()

export const timestampSchema = z.iso.datetime({ offset: true })

/** A trimmed, non-empty display name of at most `max` characters. */
export const nameSchema = (max: number) => z.string().trim().min(1).max(max)

export const memberRefSchema = z.strictObject({ membershipId: idSchema, displayName: z.string() })

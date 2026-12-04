import { z } from 'zod'
import { formatSchema, idSchema, nameSchema } from './common'

export const ARCHETYPE_NAME_MAX = 60

export const archetypeSchema = z.strictObject({
  id: idSchema,
  format: formatSchema,
  displayName: z.string(),
  /** The archetype this one reports as after an admin merge; its own id when unmerged. */
  canonicalId: idSchema,
})
export type Archetype = z.infer<typeof archetypeSchema>

/** How decks and matches name an archetype. */
export const archetypeRefSchema = z.strictObject({ id: idSchema, displayName: z.string() })

/** `POST /archetypes`: inline creation from the logger or deck form. */
export const createArchetypeRequestSchema = z.strictObject({
  format: formatSchema,
  displayName: nameSchema(ARCHETYPE_NAME_MAX),
})
export type CreateArchetypeRequest = z.infer<typeof createArchetypeRequestSchema>

/** `GET /archetypes?format=`: one format's catalog. */
export const listArchetypesQuerySchema = z.strictObject({ format: formatSchema })
export type ListArchetypesQuery = z.infer<typeof listArchetypesQuerySchema>

/**
 * The server lists canonical entries only (`canonicalId === id`). A merged alias is left out of the
 * list but still resolves by id on existing decks and matches.
 */
export const listArchetypesResponseSchema = z.strictObject({
  archetypes: z.array(archetypeSchema),
})
export type ListArchetypesResponse = z.infer<typeof listArchetypesResponseSchema>

/**
 * `POST /archetypes` response. A name whose normalized form (`normalizeArchetypeName`: trimmed,
 * spacing collapsed, lowercased) already exists in that format returns the existing canonical
 * archetype with `created: false` and status 200; a new one
 * returns 201 with `created: true`. Either way the client uses the returned archetype.
 */
export const createArchetypeResponseSchema = z.strictObject({
  archetype: archetypeSchema,
  created: z.boolean(),
})
export type CreateArchetypeResponse = z.infer<typeof createArchetypeResponseSchema>

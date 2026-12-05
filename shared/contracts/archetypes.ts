import { z } from 'zod'
import { formatSchema, idSchema, nameSchema, pathIdSchema } from './common'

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

/**
 * `GET /archetypes?format=`: one format's catalog. `&view=admin` asks for the admin catalog
 * (`adminArchetypeCatalogResponseSchema`); the server refuses it with 403 for a non-admin.
 */
export const listArchetypesQuerySchema = z.strictObject({
  format: formatSchema,
  view: z.literal('admin').optional(),
})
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

/**
 * `GET /archetypes?format=&view=admin` (admins only, PRODUCT_DESIGN §4): one row per canonical
 * archetype. `deckCount` counts current (non-archived) decks whose archetype resolves to it.
 * `matchCount` counts logged matches whose own or opponent archetype resolves to it, each match
 * once (a mirror match counts once). `aliases` are the archetypes merged into it.
 */
export const adminArchetypeSchema = z.strictObject({
  id: idSchema,
  format: formatSchema,
  displayName: z.string(),
  deckCount: z.number().int().nonnegative(),
  matchCount: z.number().int().nonnegative(),
  aliases: z.array(archetypeRefSchema),
})
export type AdminArchetype = z.infer<typeof adminArchetypeSchema>

export const adminArchetypeCatalogResponseSchema = z.strictObject({
  archetypes: z.array(adminArchetypeSchema),
})
export type AdminArchetypeCatalogResponse = z.infer<typeof adminArchetypeCatalogResponseSchema>

/**
 * `PATCH /archetypes/:id` (admins only): the same name rules as create. A name whose normalized
 * form belongs to another archetype in the format is 422 `validation_failed` with an
 * `ARCHETYPE_NAME_TAKEN` field error on `displayName` (the page offers "Merge them instead").
 */
export const renameArchetypeRequestSchema = z.strictObject({
  displayName: nameSchema(ARCHETYPE_NAME_MAX),
})
export type RenameArchetypeRequest = z.infer<typeof renameArchetypeRequestSchema>
export const ARCHETYPE_NAME_TAKEN = 'archetype_name_taken'

export const renameArchetypeResponseSchema = z.strictObject({ archetype: archetypeSchema })
export type RenameArchetypeResponse = z.infer<typeof renameArchetypeResponseSchema>

/**
 * `POST /archetypes/:id/merge` (admins only): the `:id` archetype and everything merged into it
 * report as `targetId` from now on (BACKEND_ARCHITECTURE §5). Refusals are 422 `validation_failed`
 * with a field error on `targetId`: another format, the archetype itself, or a target that is
 * itself merged into another archetype. A target in another team is 404.
 */
export const mergeArchetypeRequestSchema = z.strictObject({ targetId: pathIdSchema })
export type MergeArchetypeRequest = z.infer<typeof mergeArchetypeRequestSchema>
export const ARCHETYPE_MERGE_FORMAT_MISMATCH = 'archetype_merge_format_mismatch'
export const ARCHETYPE_MERGE_SELF = 'archetype_merge_self'
export const ARCHETYPE_MERGE_TARGET_ALIAS = 'archetype_merge_target_alias'

/** The target, and every row now mapped to it by this merge (the source and its aliases). */
export const mergeArchetypeResponseSchema = z.strictObject({
  target: archetypeSchema,
  merged: z.array(archetypeSchema).min(1),
})
export type MergeArchetypeResponse = z.infer<typeof mergeArchetypeResponseSchema>

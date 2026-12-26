import { z } from 'zod'
import { archetypeSchema } from './archetypes'
import { formatSchema, idSchema, memberNameSchema } from './common'
import { deckSchema } from './decks'
import { FLAG_KEYS, type FlagKey } from '../flags'

export const roleSchema = z.enum(['member', 'team_sharer', 'admin'])
export type Role = z.infer<typeof roleSchema>

/**
 * `GET /bootstrap`: what the app needs at startup (FRONTEND_ARCHITECTURE §4). Only the viewer's
 * own team; no email, provider tokens, or other teams' data.
 */
export const viewerSchema = z.strictObject({
  membershipId: idSchema,
  displayName: z.string(),
  role: roleSchema,
})
export type Viewer = z.infer<typeof viewerSchema>

/** Every declared flag, resolved on the server; each key is required (#282). */
export const flagsSchema = z.strictObject(
  Object.fromEntries(FLAG_KEYS.map((key) => [key, z.boolean()])) as Record<FlagKey, z.ZodBoolean>,
)

export const bootstrapResponseSchema = z.strictObject({
  viewer: viewerSchema,
  /** The viewer's own team: its name only (#138), shown in the sidebar. */
  team: z.strictObject({ name: z.string() }),
  /** Derived from the role on the server (PRODUCT_DESIGN §4); the UI only reads them. */
  capabilities: z.strictObject({
    canInvite: z.boolean(),
    canManageMembers: z.boolean(),
    canManageArchetypes: z.boolean(),
    canManageSeasons: z.boolean(),
  }),
  formats: z.array(z.strictObject({ key: formatSchema, label: z.string() })),
  /** The viewer's own active (unarchived) decks. */
  decks: z.array(deckSchema),
  /** Null when there is none, or it was archived or deleted: the logger then asks for a deck. */
  rememberedDeckId: idSchema.nullable(),
  /** Catalog for the remembered deck's format; empty when there is no remembered deck. */
  archetypes: z.array(archetypeSchema),
  /** Every declared flag, resolved for the viewer. */
  flags: flagsSchema,
})
export type BootstrapResponse = z.infer<typeof bootstrapResponseSchema>

/** `PATCH /me/preferences`: 204 with no body. The deck must be the viewer's own. */
export const preferencesRequestSchema = z.strictObject({ lastDeckId: idSchema })
export type PreferencesRequest = z.infer<typeof preferencesRequestSchema>

/**
 * `PATCH /me/name`: rename the caller's own active membership (#222). There is no membership id,
 * so nobody can rename another member. 200 with the updated viewer.
 */
export const updateNameRequestSchema = z.strictObject({ displayName: memberNameSchema })
export type UpdateNameRequest = z.infer<typeof updateNameRequestSchema>
export const updateNameResponseSchema = viewerSchema

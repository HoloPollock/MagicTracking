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

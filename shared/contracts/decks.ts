import { z } from 'zod'
import { archetypeRefSchema } from './archetypes'
import {
  formatSchema,
  idSchema,
  memberRefSchema,
  nameSchema,
  timestampSchema,
  versionSchema,
} from './common'

export const DECK_NAME_MAX = 80

/** `POST /decks`. The owner is the signed-in member, never a request field. */
export const createDeckRequestSchema = z.strictObject({
  name: nameSchema(DECK_NAME_MAX),
  format: formatSchema,
  archetypeId: idSchema,
})
export type CreateDeckRequest = z.infer<typeof createDeckRequestSchema>

/** `PATCH /decks/:id`. Format is fixed after the first match, so it is not editable here. */
export const editDeckRequestSchema = z.strictObject({
  name: nameSchema(DECK_NAME_MAX),
  archetypeId: idSchema,
  version: versionSchema,
})
export type EditDeckRequest = z.infer<typeof editDeckRequestSchema>

export const deckSchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  format: formatSchema,
  archetype: archetypeRefSchema,
  owner: memberRefSchema,
  archivedAt: timestampSchema.nullable(),
  hasMatches: z.boolean(),
  version: versionSchema,
})
export type Deck = z.infer<typeof deckSchema>

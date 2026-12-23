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
  /** Same key and contents again: the same deck, not a second one. Optional for older clients. */
  idempotencyKey: z.uuid().optional(),
})
export type CreateDeckRequest = z.infer<typeof createDeckRequestSchema>

/**
 * `PATCH /decks/:id`. `format` may change only while the deck has no matches (PRODUCT_DESIGN §5);
 * after that it is 422 with a `DECK_FORMAT_LOCKED` field error on `format`. `archetypeId` is
 * always checked against the deck's (new) format, so a format change sends a matching archetype.
 */
export const editDeckRequestSchema = z.strictObject({
  name: nameSchema(DECK_NAME_MAX),
  format: formatSchema.optional(),
  archetypeId: idSchema,
  version: versionSchema,
})
export const DECK_FORMAT_LOCKED = 'deck_format_locked'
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

/** A deck as `GET /decks` lists it: the owner says whether they have left the team. */
export const teamDeckSchema = deckSchema.extend({
  owner: memberRefSchema.extend({ formerMember: z.boolean() }),
  /** Matches logged with this deck (one per match, not per game). */
  matchCount: z.number().int().nonnegative(),
})
export type TeamDeck = z.infer<typeof teamDeckSchema>

/**
 * `GET /decks`: every deck in the viewer's team, archived ones included, in one flat list. The
 * client groups it: own decks have `owner.membershipId` equal to the bootstrap viewer's, and
 * archived decks have a non-null `archivedAt`.
 */
export const listDecksResponseSchema = z.strictObject({ decks: z.array(teamDeckSchema) })
export type ListDecksResponse = z.infer<typeof listDecksResponseSchema>

/** `PATCH /decks/:id` to archive (`true`) or unarchive (`false`) a deck; nothing else changes. */
export const archiveDeckRequestSchema = z.strictObject({
  archived: z.boolean(),
  version: versionSchema,
})
export type ArchiveDeckRequest = z.infer<typeof archiveDeckRequestSchema>

/**
 * Every `PATCH /decks/:id` body: an edit or an archive change, never both. The response is the
 * updated `Deck`; a `version` older than the stored one is 409 `stale_edit`.
 * `POST /decks` returns 201 with the new `Deck`.
 */
export const patchDeckRequestSchema = z.union([editDeckRequestSchema, archiveDeckRequestSchema])
export type PatchDeckRequest = z.infer<typeof patchDeckRequestSchema>

/**
 * `DELETE /decks/:id` returns 204. A deck with matches is kept for history: 409 `in_use` with
 * this field error on `id`, so the client offers archiving instead.
 */
export const DECK_HAS_MATCHES = 'deck_has_matches'

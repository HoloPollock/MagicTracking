import { z } from 'zod'
import { archetypeRefSchema } from './archetypes'
import {
  formatSchema,
  idSchema,
  memberRefSchema,
  platformSchema,
  playContextSchema,
  playDrawSchema,
  resultSchema,
  textSchema,
  timestampSchema,
  versionSchema,
} from './common'

export const NOTE_MAX = 1000
/** Shape limit only; the sequence rules live in shared/domain/match-result (#28). */
export const GAMES_MAX = 50

/** Explicit opponent choice: a known archetype or Unknown. There is no "not chosen" value. */
export const opponentInputSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('known'), archetypeId: idSchema }),
  z.strictObject({ kind: z.literal('unknown') }),
])

/** Validated for shape only; `validateMatchResult` (shared/domain) applies the result rules. */
export const matchResultInputSchema = z.discriminatedUnion('mode', [
  z.strictObject({
    mode: z.literal('games'),
    games: z.array(resultSchema).max(GAMES_MAX),
    drawConfirmed: z.boolean().optional(),
  }),
  z.strictObject({ mode: z.literal('match_only'), outcome: resultSchema }),
])

/** A blank note is no note: it becomes `undefined`, so storage has a single "none" (null). */
const noteSchema = textSchema
  .trim()
  .max(NOTE_MAX)
  .transform((note) => note || undefined)

/** The optional match details (#545), `null` when unspecified. Independent of each other and of the entry mode. */
const matchDetailFields = {
  platform: platformSchema.nullable(),
  playContext: playContextSchema.nullable(),
  playDraw: playDrawSchema.nullable(),
}

/** On create, `null` is the same as omitted, so a retry hashes the same either way. */
const nullAsOmitted = <T extends z.ZodType>(schema: T) =>
  schema.transform((value) => value ?? undefined).optional()

/**
 * `POST /matches`. Player, team, format, and logged-at time are server-derived, so they are not
 * fields here, and `.strictObject` rejects them if a client sends them.
 */
export const createMatchRequestSchema = z.strictObject({
  deckId: idSchema,
  opponent: opponentInputSchema,
  result: matchResultInputSchema,
  note: noteSchema.optional(),
  /**
   * The teammate this match was against, if any (a membership id); omitted means not a teammate.
   * Lowercased so a retry in another letter case hashes the same as the original (#428).
   */
  opponentMember: idSchema.toLowerCase().optional(),
  platform: nullAsOmitted(matchDetailFields.platform),
  playContext: nullAsOmitted(matchDetailFields.playContext),
  playDraw: nullAsOmitted(matchDetailFields.playDraw),
  /** The logger's submission ID; an identical retry returns the original response. */
  idempotencyKey: z.uuid(),
})
export type CreateMatchRequest = z.infer<typeof createMatchRequestSchema>

/**
 * `PATCH /matches/:id`: the complete replacement state plus the version it was based on.
 * An omitted `note` or `opponentMember` is part of that state: it clears it. The match details
 * differ on purpose: `null` clears one, but an omitted one keeps its stored value, so a tab opened
 * before they shipped, or a viewer with `matchDetails` off, can't erase them by saving an edit.
 */
export const editMatchRequestSchema = z.strictObject({
  opponent: opponentInputSchema,
  result: matchResultInputSchema,
  note: noteSchema.optional(),
  opponentMember: idSchema.toLowerCase().optional(),
  platform: matchDetailFields.platform.optional(),
  playContext: matchDetailFields.playContext.optional(),
  playDraw: matchDetailFields.playDraw.optional(),
  version: versionSchema,
})
export type EditMatchRequest = z.infer<typeof editMatchRequestSchema>

export const matchSchema = z.strictObject({
  id: idSchema,
  reporter: memberRefSchema,
  deck: z.strictObject({ id: idSchema, name: z.string() }),
  /** Snapshotted from the deck when the match was logged. */
  format: formatSchema,
  ownArchetype: archetypeRefSchema,
  opponent: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('known'), archetype: archetypeRefSchema }),
    z.strictObject({ kind: z.literal('unknown') }),
  ]),
  mode: z.enum(['games', 'match_only']),
  /** Ordered games; empty for match-only entries. */
  games: z.array(resultSchema),
  outcome: resultSchema,
  note: z.string().nullable(),
  /**
   * The teammate opponent, or null; former members are shown the same way as `reporter`.
   */
  opponentMember: memberRefSchema.nullable(),
  ...matchDetailFields,
  loggedAt: timestampSchema,
  updatedAt: timestampSchema,
  version: versionSchema,
})
export type Match = z.infer<typeof matchSchema>

export const MATCH_LIST_LIMIT_DEFAULT = 20
export const MATCH_LIST_LIMIT_MAX = 50

/**
 * `GET /matches` paging, alongside the report filters (`reportFiltersSchema`). `cursor` is the
 * opaque `nextCursor` of the previous page; a malformed one is 422.
 */
export const matchListPageSchema = z.object({
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(MATCH_LIST_LIMIT_MAX).default(MATCH_LIST_LIMIT_DEFAULT),
})
export type MatchListPage = z.infer<typeof matchListPageSchema>

/** A listed match: `isOwn` is true only for the caller's own entries (admins included). */
export const listedMatchSchema = matchSchema.extend({ isOwn: z.boolean() })
export type ListedMatch = z.infer<typeof listedMatchSchema>

/** `GET /matches/:id`: the same shape as a list item. */
export const matchResponseSchema = listedMatchSchema

/** Newest first (`loggedAt` desc, then id desc); `nextCursor` is null on the last page. */
export const matchListResponseSchema = z.strictObject({
  items: z.array(listedMatchSchema),
  nextCursor: z.string().nullable(),
})
export type MatchListResponse = z.infer<typeof matchListResponseSchema>

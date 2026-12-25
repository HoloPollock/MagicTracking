import { sql } from 'drizzle-orm'
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import { NOTE_MAX } from '../../../shared/contracts/matches'
import { archetype, deck } from './catalog'
import { format, membership, team } from './team'

/**
 * A logged match. Format and own archetype are snapshots taken at log time (BACKEND_ARCHITECTURE
 * §5); composite FKs keep the deck and both archetypes in the match's team and format.
 */
export const match = pgTable(
  'match',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    teamId: uuid('team_id')
      .notNull()
      .references(() => team.id, { onDelete: 'restrict' }),
    reporterMembershipId: uuid('reporter_membership_id').notNull(),
    deckId: uuid('deck_id').notNull(),
    format: text('format')
      .notNull()
      .references(() => format.key, { onDelete: 'restrict' }),
    ownArchetypeId: uuid('own_archetype_id').notNull(),
    opponentStatus: text('opponent_status').notNull(),
    opponentArchetypeId: uuid('opponent_archetype_id'),
    entryMode: text('entry_mode').notNull(),
    outcome: text('outcome').notNull(),
    note: text('note'),
    /** The teammate this match was against (#411, #419); null when the opponent wasn't a teammate. */
    opponentMembershipId: uuid('opponent_member_id'),
    /** Optional details (#549), null when unspecified; the contract holds the allowed values. */
    platform: text('platform'),
    playContext: text('play_context'),
    playDraw: text('play_draw'),
    /** Database time at the original save; preserved on edits. */
    loggedAt: timestamp('logged_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    version: integer('version').notNull().default(1),
  },
  (t) => [
    foreignKey({
      name: 'match_reporter_fk',
      columns: [t.reporterMembershipId, t.teamId],
      foreignColumns: [membership.id, membership.teamId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'match_deck_fk',
      columns: [t.deckId, t.teamId, t.format],
      foreignColumns: [deck.id, deck.teamId, deck.format],
    }).onDelete('restrict'),
    foreignKey({
      name: 'match_own_archetype_fk',
      columns: [t.ownArchetypeId, t.teamId, t.format],
      foreignColumns: [archetype.id, archetype.teamId, archetype.format],
    }).onDelete('restrict'),
    // MATCH SIMPLE: a null opponent archetype (Unknown) skips this check.
    foreignKey({
      name: 'match_opponent_archetype_fk',
      columns: [t.opponentArchetypeId, t.teamId, t.format],
      foreignColumns: [archetype.id, archetype.teamId, archetype.format],
    }).onDelete('restrict'),
    // MATCH SIMPLE: null skips it; otherwise the teammate is a membership of the match's team.
    foreignKey({
      name: 'match_opponent_member_fk',
      columns: [t.opponentMembershipId, t.teamId],
      foreignColumns: [membership.id, membership.teamId],
    }).onDelete('restrict'),
    check('match_opponent_status_ck', sql`${t.opponentStatus} in ('known', 'unknown')`),
    // Known ⇔ an opponent archetype; a missing selection is never stored as Unknown.
    check(
      'match_opponent_archetype_ck',
      sql`(${t.opponentStatus} = 'known') = (${t.opponentArchetypeId} is not null)`,
    ),
    check('match_entry_mode_ck', sql`${t.entryMode} in ('games', 'match_only')`),
    check('match_outcome_ck', sql`${t.outcome} in ('W', 'L', 'D')`),
    check('match_version_ck', sql`${t.version} >= 1`),
    check('match_note_length_ck', sql`char_length(${t.note}) <= ${sql.raw(String(NOTE_MAX))}`),
    index('match_team_logged_idx').on(t.teamId, t.loggedAt, t.id),
    index('match_reporter_logged_idx').on(t.reporterMembershipId, t.loggedAt, t.id),
    // Deck-scoped lookups: hasMatches on decks and the deck-delete check (#92, #93).
    index('match_deck_idx').on(t.deckId),
  ],
)

/** Ordered games of a match; removed with it (the only cascade in the play schema). */
export const game = pgTable(
  'game',
  {
    matchId: uuid('match_id')
      .notNull()
      .references(() => match.id, { onDelete: 'cascade' }),
    ordinal: integer('ordinal').notNull(),
    result: text('result').notNull(),
  },
  (t) => [
    primaryKey({ name: 'game_pk', columns: [t.matchId, t.ordinal] }),
    check('game_ordinal_ck', sql`${t.ordinal} >= 1`),
    check('game_result_ck', sql`${t.result} in ('W', 'L', 'D')`),
  ],
)

/** Committed in the same transaction as the create it protects (BACKEND_ARCHITECTURE §7). */
export const idempotencyRecord = pgTable(
  'idempotency_record',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    actorMembershipId: uuid('actor_membership_id')
      .notNull()
      .references(() => membership.id, { onDelete: 'restrict' }),
    operation: text('operation').notNull(),
    key: text('key').notNull(),
    requestHash: text('request_hash').notNull(),
    response: jsonb('response').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('idempotency_actor_operation_key_uq').on(t.actorMembershipId, t.operation, t.key)],
)

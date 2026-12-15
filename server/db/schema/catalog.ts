import { sql } from 'drizzle-orm'
import {
  check,
  foreignKey,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import { ARCHETYPE_NAME_MAX } from '../../../shared/contracts/archetypes'
import { DECK_NAME_MAX } from '../../../shared/contracts/decks'
import { format, membership, team } from './team'

/*
 * Team and format consistency is enforced with composite foreign keys: archetype and deck expose
 * a unique (id, team_id, format), and every reference to them carries the same team and format,
 * so a cross-team or cross-format reference cannot be stored (BACKEND_ARCHITECTURE §5).
 */

export const archetype = pgTable(
  'archetype',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    teamId: uuid('team_id')
      .notNull()
      .references(() => team.id, { onDelete: 'restrict' }),
    format: text('format')
      .notNull()
      .references(() => format.key, { onDelete: 'restrict' }),
    displayName: text('display_name').notNull(),
    /** Trimmed, case-folded, whitespace-collapsed name used for exact duplicate prevention. */
    normalizedName: text('normalized_name').notNull(),
    /**
     * The reporting group after admin merges; the row's own id when unmerged. Kept flat.
     * Inserts pass both explicitly (`id: randomUUID(), canonicalId: id`).
     */
    canonicalId: uuid('canonical_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('archetype_team_format_name_uq').on(t.teamId, t.format, t.normalizedName),
    unique('archetype_id_team_format_uq').on(t.id, t.teamId, t.format),
    foreignKey({
      name: 'archetype_canonical_fk',
      columns: [t.canonicalId, t.teamId, t.format],
      foreignColumns: [t.id, t.teamId, t.format],
    }).onDelete('restrict'),
    check(
      'archetype_display_name_length_ck',
      sql`char_length(${t.displayName}) <= ${sql.raw(String(ARCHETYPE_NAME_MAX))}`,
    ),
  ],
)

export const deck = pgTable(
  'deck',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    teamId: uuid('team_id')
      .notNull()
      .references(() => team.id, { onDelete: 'restrict' }),
    ownerMembershipId: uuid('owner_membership_id').notNull(),
    name: text('name').notNull(),
    format: text('format')
      .notNull()
      .references(() => format.key, { onDelete: 'restrict' }),
    archetypeId: uuid('archetype_id').notNull(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('deck_id_team_format_uq').on(t.id, t.teamId, t.format),
    unique('deck_id_team_uq').on(t.id, t.teamId),
    foreignKey({
      name: 'deck_owner_fk',
      columns: [t.ownerMembershipId, t.teamId],
      foreignColumns: [membership.id, membership.teamId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'deck_archetype_fk',
      columns: [t.archetypeId, t.teamId, t.format],
      foreignColumns: [archetype.id, archetype.teamId, archetype.format],
    }).onDelete('restrict'),
    check('deck_version_ck', sql`${t.version} >= 1`),
    check('deck_name_length_ck', sql`char_length(${t.name}) <= ${sql.raw(String(DECK_NAME_MAX))}`),
  ],
)

/**
 * `team_id` is copied from the membership by a trigger (migration 0008), so the deck reference
 * stays inside the member's team. The deck FK clears only `last_deck_id` (`SET NULL (col)` is
 * hand-written in that migration; Drizzle can't express the column list).
 */
export const memberPreference = pgTable(
  'member_preference',
  {
    membershipId: uuid('membership_id').primaryKey(),
    teamId: uuid('team_id').notNull(),
    /** Cleared rather than blocking when an unused deck is deleted. */
    lastDeckId: uuid('last_deck_id'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'member_preference_membership_fk',
      columns: [t.membershipId, t.teamId],
      foreignColumns: [membership.id, membership.teamId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'member_preference_deck_fk',
      columns: [t.lastDeckId, t.teamId],
      foreignColumns: [deck.id, deck.teamId],
    }).onDelete('set null'),
  ],
)

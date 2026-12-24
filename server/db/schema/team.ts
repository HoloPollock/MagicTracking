import { sql } from 'drizzle-orm'
import {
  check,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import { MEMBER_NAME_MAX, TEAM_NAME_MAX } from '../../../shared/contracts/common'
import { user } from './auth'

export const team = pgTable(
  'team',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Who made the team with `POST /teams`; null for the first team and once that user is erased. */
    createdByUserId: text('created_by_user_id').references(() => user.id, { onDelete: 'set null' }),
    /** Set when the last active member goes; the daily purge deletes the team 30 days later (#444 5a). */
    emptiedAt: timestamp('emptied_at', { withTimezone: true }),
    /** Decides which day a match falls on for seasons; null until an admin chooses one. */
    timeZone: text('time_zone'),
  },
  (t) => [
    index('team_created_by_user_id_idx').on(t.createdByUserId),
    index('team_emptied_at_idx')
      .on(t.emptiedAt)
      .where(sql`${t.emptiedAt} is not null`),
    check(
      'team_name_length_ck',
      sql`char_length(${t.name}) between 1 and ${sql.raw(String(TEAM_NAME_MAX))}`,
    ),
  ],
)

/**
 * The historical player identity (BACKEND_ARCHITECTURE §5): removal changes status and keeps the
 * row, so deleting a referenced team is restricted. Deleting the auth user (on-request erasure,
 * #261) sets `user_id` to null and the membership stays as a former member.
 */
export const membership = pgTable(
  'membership',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    teamId: uuid('team_id')
      .notNull()
      .references(() => team.id, { onDelete: 'restrict' }),
    /** Null once the member's sign-in identity was erased (`server/cli/erase-member.ts`). */
    userId: text('user_id').references(() => user.id, { onDelete: 'set null' }),
    displayName: text('display_name').notNull(),
    role: text('role').notNull().default('member'),
    status: text('status').notNull().default('active'),
    removedAt: timestamp('removed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('membership_team_user_uq').on(t.teamId, t.userId),
    // Target for composite FKs that keep owners, reporters, and invite creators in the same team.
    unique('membership_id_team_uq').on(t.id, t.teamId),
    // Every protected request resolves the viewer's membership by user id (BACKEND_ARCHITECTURE §6).
    index('membership_user_id_idx').on(t.userId),
    check('membership_role_ck', sql`${t.role} in ('member', 'team_sharer', 'admin')`),
    check(
      'membership_display_name_length_ck',
      sql`char_length(${t.displayName}) between 1 and ${sql.raw(String(MEMBER_NAME_MAX))}`,
    ),
    check('membership_status_ck', sql`${t.status} in ('active', 'removed')`),
    // A removed member has a removal time; an active one does not.
    check(
      'membership_removed_at_ck',
      sql`(${t.status} = 'removed') = (${t.removedAt} is not null)`,
    ),
  ],
)

/** Stable format keys, seeded by the migration (PRODUCT_DESIGN §2). */
export const format = pgTable('format', {
  key: text('key').primaryKey(),
  label: text('label').notNull(),
})

/** Invite links store only a hash of the token (BACKEND_ARCHITECTURE §5); never the raw value. */
export const invite = pgTable(
  'invite',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    teamId: uuid('team_id')
      .notNull()
      .references(() => team.id, { onDelete: 'restrict' }),
    creatorMembershipId: uuid('creator_membership_id').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    /** Null means the link never expires. */
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'invite_creator_fk',
      columns: [t.creatorMembershipId, t.teamId],
      foreignColumns: [membership.id, membership.teamId],
    }).onDelete('restrict'),
  ],
)

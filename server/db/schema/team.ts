import { sql } from 'drizzle-orm'
import { check, index, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'
import { user } from './auth'

export const team = pgTable('team', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

/**
 * The historical player identity (BACKEND_ARCHITECTURE §5): removal changes status and keeps the
 * row, so deleting a referenced user or team is restricted rather than cascaded.
 */
export const membership = pgTable(
  'membership',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    teamId: uuid('team_id')
      .notNull()
      .references(() => team.id, { onDelete: 'restrict' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    displayName: text('display_name').notNull(),
    role: text('role').notNull().default('member'),
    status: text('status').notNull().default('active'),
    removedAt: timestamp('removed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('membership_team_user_uq').on(t.teamId, t.userId),
    // Every protected request resolves the viewer's membership by user id (BACKEND_ARCHITECTURE §6).
    index('membership_user_id_idx').on(t.userId),
    check('membership_role_ck', sql`${t.role} in ('member', 'team_sharer', 'admin')`),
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

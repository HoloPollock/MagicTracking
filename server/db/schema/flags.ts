import { sql } from 'drizzle-orm'
import { boolean, check, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'
import { membership, team } from './team'

/**
 * Stored feature flag values (spike #260). Exactly the target column matching `scope` is set, so
 * a row is global, for one team, or for one membership. A missing row means off.
 */
export const featureFlag = pgTable(
  'feature_flag',
  {
    key: text('key').notNull(),
    scope: text('scope').notNull(),
    teamId: uuid('team_id').references(() => team.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id').references(() => membership.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One row per key and target; the global row has both targets null, hence NULLS NOT DISTINCT.
    unique('feature_flag_target_uq').on(t.key, t.teamId, t.membershipId).nullsNotDistinct(),
    check(
      'feature_flag_scope_ck',
      sql`(${t.scope} = 'global' and ${t.teamId} is null and ${t.membershipId} is null)
        or (${t.scope} = 'team' and ${t.teamId} is not null and ${t.membershipId} is null)
        or (${t.scope} = 'membership' and ${t.membershipId} is not null and ${t.teamId} is null)`,
    ),
  ],
)

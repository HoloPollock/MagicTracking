import { sql } from 'drizzle-orm'
import { check, date, integer, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'
import { SEASON_NAME_MAX } from '../../../shared/contracts/seasons'
import { format, team } from './team'

/** A named date range in one format (docs/seasons/SEASONS.md). Matches never point here. */
export const season = pgTable(
  'season',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    teamId: uuid('team_id')
      .notNull()
      .references(() => team.id, { onDelete: 'restrict' }),
    format: text('format')
      .notNull()
      .references(() => format.key, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    startsOn: date('starts_on').notNull(),
    /** The last day an admin set, included; null = open until the format's next season. */
    endsOn: date('ends_on'),
    version: integer('version').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('season_team_format_starts_on_uq').on(t.teamId, t.format, t.startsOn),
    check(
      'season_name_length_ck',
      sql`char_length(${t.name}) between 1 and ${sql.raw(String(SEASON_NAME_MAX))}`,
    ),
    check('season_dates_ck', sql`${t.endsOn} >= ${t.startsOn}`),
  ],
)

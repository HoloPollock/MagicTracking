import { sql } from 'drizzle-orm'
import { boolean, check, index, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'

/*
 * Better Auth 1.7.29 core tables, written to match `getAuthTables()` from `better-auth/db` for
 * that version (the separate @better-auth/cli lags at 1.4.x). Property names are what the Drizzle
 * adapter reads; columns are snake_case. Session and account rows belong to the user, so they
 * cascade with it as Better Auth expects; team history never references these tables directly.
 */

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}

/*
 * Minimal login data (owner decision #79, BACKEND_ARCHITECTURE §6): the columns stay because
 * Better Auth expects them, and CHECK constraints keep the personal ones empty.
 */

export const user = pgTable(
  'user',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    /** A keyed hash `…@hash.invalid` or `<provider>-<subject>@users.invalid`; never readable. */
    email: text('email').notNull().unique(),
    emailVerified: boolean('email_verified').notNull().default(false),
    image: text('image'),
    ...timestamps,
  },
  (t) => [check('user_no_image_ck', sql`${t.image} is null`)],
)

export const session = pgTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    token: text('token').notNull().unique(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    ...timestamps,
  },
  (t) => [
    index('session_user_id_idx').on(t.userId),
    check('session_no_tracking_ck', sql`${t.ipAddress} is null and ${t.userAgent} is null`),
  ],
)

export const account = pgTable(
  'account',
  {
    id: text('id').primaryKey(),
    /** The provider's subject ID: the identity key, never the email (BACKEND_ARCHITECTURE §6). */
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    scope: text('scope'),
    password: text('password'),
    ...timestamps,
  },
  (t) => [
    index('account_user_id_idx').on(t.userId),
    uniqueIndex('account_provider_subject_uq').on(t.providerId, t.accountId),
    check('account_no_password_ck', sql`${t.password} is null`),
    check(
      'account_no_tokens_ck',
      sql`${t.accessToken} is null and ${t.refreshToken} is null and ${t.idToken} is null and ${t.scope} is null and ${t.accessTokenExpiresAt} is null and ${t.refreshTokenExpiresAt} is null`,
    ),
  ],
)

export const verification = pgTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [index('verification_identifier_idx').on(t.identifier)],
)

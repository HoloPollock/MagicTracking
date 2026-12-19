import { betterAuth, type BetterAuthOptions } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { testUtils } from 'better-auth/plugins'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { SIGN_IN_ERROR_PATH } from '../../shared/contracts/access'
import { account, session, user, verification } from '../db/schema/auth'
import { discordProfileToUser, googleProfileToUser } from './login-data'

/*
 * Better Auth for MagicTracking (BACKEND_ARCHITECTURE §6, owner decision #79): Google and Discord
 * only, no account linking, no passwords, and no personal data kept beyond a keyed email hash.
 */

export interface AuthEnv {
  BETTER_AUTH_SECRET?: string | undefined
  BETTER_AUTH_URL?: string | undefined
  AUTH_EMAIL_HMAC_KEY?: string | undefined
  GOOGLE_CLIENT_ID?: string | undefined
  GOOGLE_CLIENT_SECRET?: string | undefined
  DISCORD_CLIENT_ID?: string | undefined
  DISCORD_CLIENT_SECRET?: string | undefined
  /** `1` enables test-mode sign-in, unless NODE_ENV is production or this is a Vercel deployment. */
  AUTH_TEST_MODE?: string | undefined
  NODE_ENV?: string | undefined
  VERCEL_ENV?: string | undefined
}

/** A short or guessable key would let stored `@hash.invalid` values be brute-forced to emails. */
export const MIN_HMAC_KEY_LENGTH = 32

/** Test-mode sign-in needs the explicit flag, a non-production NODE_ENV, and no Vercel deployment. */
export function isTestModeEnabled(env: AuthEnv): boolean {
  return env.AUTH_TEST_MODE === '1' && env.NODE_ENV !== 'production' && !env.VERCEL_ENV
}

/** Plain-http local development is the only place cookies may drop `Secure`. */
export function isLocalHttp(baseURL: string | undefined): boolean {
  if (!baseURL) return false
  const url = new URL(baseURL)
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
}

/** Personal or provider data Better Auth would otherwise store: always blanked (#79 items 2–3). */
const blankAccount = <T extends object>(data: T) => ({
  data: {
    ...data,
    password: null,
    accessToken: null,
    refreshToken: null,
    idToken: null,
    scope: null,
    accessTokenExpiresAt: null,
    refreshTokenExpiresAt: null,
  },
})
const blankSession = <T extends object>(data: T) => ({
  data: { ...data, ipAddress: null, userAgent: null },
})

type SocialProviders = NonNullable<BetterAuthOptions['socialProviders']>

export function createAuth(
  db: NodePgDatabase,
  env: AuthEnv,
  /** Tests only: stub provider behaviour (for example `getUserInfo`), never used by the app. */
  providerOverrides: { google?: object; discord?: object } = {},
) {
  const hmacKey = env.AUTH_EMAIL_HMAC_KEY
  if (!hmacKey || hmacKey.length < MIN_HMAC_KEY_LENGTH) {
    throw new Error(`AUTH_EMAIL_HMAC_KEY must be set to at least ${MIN_HMAC_KEY_LENGTH} characters`)
  }

  // A provider with missing variables is left out instead of crashing startup.
  const socialProviders: SocialProviders = {}
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    socialProviders.google = {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      mapProfileToUser: (profile) => googleProfileToUser(profile, hmacKey),
      overrideUserInfoOnSignIn: false,
      ...providerOverrides.google,
    }
  }
  if (env.DISCORD_CLIENT_ID && env.DISCORD_CLIENT_SECRET) {
    socialProviders.discord = {
      clientId: env.DISCORD_CLIENT_ID,
      clientSecret: env.DISCORD_CLIENT_SECRET,
      mapProfileToUser: (profile) => discordProfileToUser(profile, hmacKey),
      overrideUserInfoOnSignIn: false,
      ...providerOverrides.discord,
    }
  }

  return betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    basePath: '/api/auth',
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: { user, session, account, verification },
    }),
    emailAndPassword: { enabled: false },
    // Sessions last 7 days and renew on use, at most once a day (#108 item 2); expired rows are
    // deleted by the scheduled purge (#263).
    session: { expiresIn: 60 * 60 * 24 * 7, updateAge: 60 * 60 * 24 },
    account: { accountLinking: { enabled: false } },
    socialProviders,
    advanced: {
      ipAddress: { disableIpTracking: true },
      useSecureCookies: !isLocalHttp(env.BETTER_AUTH_URL),
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax' },
    },
    databaseHooks: {
      account: {
        create: { before: async (data) => blankAccount(data) },
        update: { before: async (data) => blankAccount(data) },
      },
      session: {
        create: { before: async (data) => blankSession(data) },
        update: { before: async (data) => blankSession(data) },
      },
    },
    // OAuth failures go through SIGN_IN_ERROR_PATH, which redirects to `/login?error=<code>` with
    // only the closed codes from shared/contracts/access.ts (#109), e.g. `provider_conflict` when
    // the same verified email already belongs to the other provider.
    // `throw`: an unexpected error (a database failure) leaves Better Auth instead of being printed
    // in full by its router, query parameters included; our request log names it by class and
    // code only (#500). Its own error responses are unchanged; a 500 among them no longer adds an
    // `[auth] INTERNAL_SERVER_ERROR` line, and the request log still records it.
    onAPIError: { errorURL: `${env.BETTER_AUTH_URL ?? ''}${SIGN_IN_ERROR_PATH}`, throw: true },
    // Message only: never log the extra arguments, which can hold profiles or tokens (#79 item 5).
    logger: {
      // eslint-disable-next-line no-console -- in tests/integration/log-redaction.test.ts
      log: (level, message) => console[level === 'debug' ? 'log' : level](`[auth] ${message}`),
    },
    plugins: isTestModeEnabled(env) ? [testUtils()] : [],
  })
}

export type Auth = ReturnType<typeof createAuth>

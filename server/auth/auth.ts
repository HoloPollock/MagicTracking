import { betterAuth, type BetterAuthOptions } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { testUtils } from 'better-auth/plugins'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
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
  /** `1` enables test-mode sign-in, unless NODE_ENV is production. */
  AUTH_TEST_MODE?: string | undefined
  NODE_ENV?: string | undefined
}

/** Test-mode sign-in needs the explicit flag and a non-production environment. */
export function isTestModeEnabled(env: AuthEnv): boolean {
  return env.AUTH_TEST_MODE === '1' && env.NODE_ENV !== 'production'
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
  if (!hmacKey) throw new Error('AUTH_EMAIL_HMAC_KEY is not set')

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
    account: { accountLinking: { enabled: false } },
    socialProviders,
    advanced: {
      ipAddress: { disableIpTracking: true },
      // Secure everywhere except plain-http localhost development.
      useSecureCookies: !env.BETTER_AUTH_URL?.startsWith('http://localhost'),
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
    // Message only: never log the extra arguments, which can hold profiles or tokens (#79 item 5).
    logger: {
      log: (level, message) => console[level === 'debug' ? 'log' : level](`[auth] ${message}`),
    },
    plugins: isTestModeEnabled(env) ? [testUtils()] : [],
  })
}

export type Auth = ReturnType<typeof createAuth>

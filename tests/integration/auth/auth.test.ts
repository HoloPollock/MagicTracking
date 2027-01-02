import { randomBytes } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, describe, expect, it } from 'vitest'
import { createAuth, isTestModeEnabled } from '../../../server/auth/auth'
import { PLACEHOLDER_NAME, discordProfileToUser } from '../../../server/auth/login-data'
import { toSignInError } from '../../../server/auth/sign-in-error'
import { databaseUrl } from '../db/test-database'

// Real Better Auth on the throwaway database; keys are generated per run, never committed.
const pool = new pg.Pool({ connectionString: databaseUrl, max: 3 })
const db = drizzle(pool)
const hmacKey = randomBytes(32).toString('hex')
const run = randomBytes(4).toString('hex')
const email = `Sam.${run}@Example.com`

const env = {
  BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
  BETTER_AUTH_URL: 'http://localhost:3000',
  AUTH_EMAIL_HMAC_KEY: hmacKey,
  GOOGLE_CLIENT_ID: 'test-google',
  GOOGLE_CLIENT_SECRET: 'test-google-secret',
  DISCORD_CLIENT_ID: 'test-discord',
  DISCORD_CLIENT_SECRET: 'test-discord-secret',
  AUTH_TEST_MODE: '1',
  NODE_ENV: 'test',
}

/** An unsigned JWT: Google's getUserInfo only decodes it; verification is stubbed below. */
const idToken = (claims: Record<string, unknown>) =>
  [{ alg: 'none' }, claims, 'sig']
    .map((p) => Buffer.from(typeof p === 'string' ? p : JSON.stringify(p)).toString('base64url'))
    .join('.')

let discordProfile: Record<string, unknown> = {}
const auth = createAuth(db, env, {
  google: { verifyIdToken: async () => true },
  // Discord has no ID-token flow; this stands in for its /users/@me fetch and applies the same
  // mapProfileToUser the real provider runs.
  discord: {
    verifyIdToken: async () => true,
    getUserInfo: async () => ({
      user: {
        id: String(discordProfile.id),
        ...discordProfileToUser(discordProfile as { id: string }, hmacKey),
      },
      data: discordProfile,
    }),
  },
})

const signIn = (provider: 'google' | 'discord', token: string) =>
  auth.api.signInSocial({
    body: { provider, idToken: { token, accessToken: 'provider-access-token' } },
    asResponse: true,
  })

afterAll(async () => {
  await pool.end()
})

describe('provider sign-in keeps minimal login data', () => {
  it('stores a hashed email, placeholder name, no image, no tokens, and an untracked session', async () => {
    const res = await signIn(
      'google',
      idToken({
        sub: `g-${run}`,
        email,
        email_verified: true,
        name: 'Sam Real',
        picture: 'https://x/p.png',
      }),
    )
    expect(res.status).toBe(200)
    const { rows } = await db.execute<Record<string, unknown>>(sql`
      SELECT u.email, u.name, u.image, a.access_token, a.id_token, a.scope, a.password,
             s.ip_address, s.user_agent
      FROM account a JOIN "user" u ON u.id = a.user_id LEFT JOIN session s ON s.user_id = u.id
      WHERE a.provider_id = 'google' AND a.account_id = ${`g-${run}`}`)
    expect(rows[0]).toMatchObject({
      name: PLACEHOLDER_NAME,
      image: null,
      access_token: null,
      id_token: null,
      scope: null,
      password: null,
      ip_address: null,
      user_agent: null,
    })
    expect(String(rows[0]?.email)).toMatch(/^[0-9a-f]{64}@hash\.invalid$/)
    // The raw address is nowhere in the auth tables.
    const { rows: leaks } = await db.execute(sql`
      SELECT 1 FROM "user" u FULL JOIN account a ON a.user_id = u.id
      WHERE lower(u::text) LIKE ${`%${email.toLowerCase()}%`} OR lower(a::text) LIKE ${`%${email.toLowerCase()}%`}`)
    expect(leaks).toHaveLength(0)
  })

  it('refuses the same verified email from the other provider, creating nothing', async () => {
    discordProfile = { id: `d-${run}`, email: ` ${email.toUpperCase()} `, verified: true }
    const res = await signIn('discord', 'unused')
    expect(res.status).not.toBe(200)
    expect(JSON.stringify(await res.json())).toMatch(/not linked|LINK/i)
    const { rows } = await db.execute(sql`SELECT 1 FROM account WHERE account_id = ${`d-${run}`}`)
    expect(rows).toHaveLength(0)
  })

  it('a redirect-flow conflict lands on /api/v1/sign-in-error with account_not_linked (#109)', async () => {
    discordProfile = { id: `d4-${run}`, email, verified: true }
    // The code exchange is not an option Better Auth lets us override, so stub it on the provider
    // instance: no network call to Discord.
    const providers = (await auth.$context).socialProviders as unknown as {
      id: string
      validateAuthorizationCode: () => Promise<object>
    }[]
    const discord = providers.find((p) => p.id === 'discord')
    if (!discord) throw new Error('discord provider missing')
    const original = discord.validateAuthorizationCode
    discord.validateAuthorizationCode = async () => ({ accessToken: 'provider-access-token' })
    try {
      const start = await auth.handler(
        new Request('http://localhost:3000/api/auth/sign-in/social', {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
          body: JSON.stringify({ provider: 'discord', callbackURL: '/' }),
        }),
      )
      const { url } = (await start.json()) as { url: string }
      const state = new URL(url).searchParams.get('state') ?? ''
      const cookie = start.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ')
      const res = await auth.handler(
        new Request(`http://localhost:3000/api/auth/callback/discord?code=c&state=${state}`, {
          headers: { cookie },
        }),
      )
      expect(res.status).toBe(302)
      const location = new URL(res.headers.get('location') ?? '')
      expect(location.pathname).toBe('/api/v1/sign-in-error')
      expect(location.searchParams.get('error')).toBe('account_not_linked')
      expect(toSignInError(location.searchParams.get('error'))).toBe('provider_conflict')
      const { rows } = await db.execute(
        sql`SELECT 1 FROM account WHERE account_id = ${`d4-${run}`}`,
      )
      expect(rows).toHaveLength(0)
    } finally {
      discord.validateAuthorizationCode = original
    }
  })

  it('gives an unverified or missing Discord email its own identity', async () => {
    for (const profile of [
      { id: `d2-${run}`, email, verified: false },
      { id: `d3-${run}`, email: null, verified: true },
    ]) {
      discordProfile = profile
      const res = await signIn('discord', 'unused')
      expect(res.status).toBe(200)
      const { rows } = await db.execute<{ email: string }>(sql`
        SELECT u.email FROM account a JOIN "user" u ON u.id = a.user_id WHERE a.account_id = ${profile.id}`)
      expect(rows[0]?.email).toBe(`discord-${profile.id}@users.invalid`)
    }
  })
})

describe('test-mode sign-in and the current-user helper', () => {
  it('creates a session that getSession resolves; no cookie means no user', async () => {
    const ctx = await auth.$context
    const user = await ctx.test.saveUser(
      ctx.test.createUser({ email: `test-${run}@users.invalid`, name: PLACEHOLDER_NAME }),
    )
    const headers = await ctx.test.getAuthHeaders({ userId: user.id })
    expect((await auth.api.getSession({ headers }))?.user.id).toBe(user.id)
    expect(await auth.api.getSession({ headers: new Headers() })).toBeNull()
  })

  it('renews a day-old session with a Secure cookie outside local http (#881)', async () => {
    const https = createAuth(db, { ...env, BETTER_AUTH_URL: 'https://app.example.test' })
    const ctx = await https.$context
    const user = await ctx.test.saveUser(
      ctx.test.createUser({ email: `renew-${run}@users.invalid`, name: PLACEHOLDER_NAME }),
    )
    const headers = await ctx.test.getAuthHeaders({ userId: user.id })
    await db.execute(
      sql`UPDATE session SET expires_at = now() + interval '5 days' WHERE user_id = ${user.id}`,
    )
    const renewed = await https.api.getSession({ headers, returnHeaders: true })
    const [cookie, ...others] = renewed.headers.getSetCookie()
    expect(others).toEqual([])
    expect(cookie?.split('; ').slice(1).sort()).toEqual([
      'HttpOnly',
      'Max-Age=604800',
      'Path=/',
      'SameSite=Lax',
      'Secure',
    ])
  })

  it('refuses a short HMAC key', () => {
    expect(() => createAuth(db, { ...env, AUTH_EMAIL_HMAC_KEY: 'short' })).toThrow(/at least 32/)
  })

  it('is off without the flag and always off in production', () => {
    expect(isTestModeEnabled({ ...env, AUTH_TEST_MODE: undefined })).toBe(false)
    expect(isTestModeEnabled({ ...env, NODE_ENV: 'production' })).toBe(false)
    expect(isTestModeEnabled(env)).toBe(true)
  })

  it('sends OAuth failures through the sign-in error mapper', () => {
    // It then redirects to /login?error=provider_conflict or sign_in_failed (#109).
    expect(auth.options.onAPIError?.errorURL).toBe('http://localhost:3000/api/v1/sign-in-error')
  })

  it('has no email/password sign-in', async () => {
    for (const path of ['/api/auth/sign-up/email', '/api/auth/sign-in/email']) {
      const res = await auth.handler(
        new Request(`http://localhost:3000${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'x@example.test', password: 'pw-123456789', name: 'x' }),
        }),
      )
      expect(res.status).not.toBe(200)
    }
  })
})

describe('CHECK constraints from migration 0002', () => {
  it.each([
    [
      'account password',
      sql`INSERT INTO account (id, account_id, provider_id, user_id, password) SELECT ${`c1-${run}`}, 'x', 'google', id, 'pw' FROM "user" LIMIT 1`,
    ],
    [
      'account token',
      sql`INSERT INTO account (id, account_id, provider_id, user_id, access_token) SELECT ${`c2-${run}`}, 'y', 'google', id, 't' FROM "user" LIMIT 1`,
    ],
    [
      'session user agent',
      sql`INSERT INTO session (id, expires_at, token, user_id, user_agent) SELECT ${`c3-${run}`}, now(), ${`t-${run}`}, id, 'ua' FROM "user" LIMIT 1`,
    ],
    [
      'user image',
      sql`INSERT INTO "user" (id, name, email, image) VALUES (${`c4-${run}`}, 'x', ${`c4-${run}@users.invalid`}, 'https://x')`,
    ],
  ])('rejects a stored %s (23514)', async (_, statement) => {
    const err = await db.execute(statement).then(
      () => null,
      (e: { code?: string; cause?: { code?: string } }) => e.cause?.code ?? e.code,
    )
    expect(err).toBe('23514')
  })
})

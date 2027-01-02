import { randomBytes } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAuth } from '../../../server/auth/auth'
import { PLACEHOLDER_NAME, googleProfileToUser } from '../../../server/auth/login-data'
import { SIGN_IN_ERROR_PATH } from '../../../shared/contracts/access'
import { databaseUrl } from '../db/test-database'

// Better Auth switches its origin and callback-URL checks off when it loads with NODE_ENV=test or
// TEST set, as Vitest does. Without this, these tests would not run the checks production runs.
vi.hoisted(() => {
  vi.stubEnv('NODE_ENV', 'production')
  vi.stubEnv('TEST', '')
})

const APP = 'https://app.example.test'
const FOREIGN = 'https://evil.example'
const run = randomBytes(4).toString('hex')
const hmacKey = randomBytes(32).toString('hex')
const env = {
  BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
  BETTER_AUTH_URL: APP,
  AUTH_EMAIL_HMAC_KEY: hmacKey,
  GOOGLE_CLIENT_ID: 'test-google',
  GOOGLE_CLIENT_SECRET: 'test-google-secret',
}
const pool = new pg.Pool({ connectionString: databaseUrl, max: 3 })
const db = drizzle(pool)
const auth = createAuth(db, env)
const testAuth = createAuth(db, { ...env, AUTH_TEST_MODE: '1', NODE_ENV: 'test' })

const fetchStub = vi.fn<typeof fetch>()
vi.stubGlobal('fetch', fetchStub)
beforeEach(() => {
  fetchStub.mockReset().mockRejectedValue(new Error('no network in tests'))
})

const userIds: string[] = []
afterAll(async () => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  await pool.query('DELETE FROM "user" WHERE id = ANY($1)', [userIds])
  await pool.end()
})

const post = (path: string, body: object, headers: Record<string, string> = {}) =>
  auth.handler(
    new Request(`${APP}/api/auth${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: APP, ...headers },
      body: JSON.stringify(body),
    }),
  )
const refusal = async (res: Response) => [
  res.status,
  ((await res.json()) as { code?: string }).code,
]
const signIn = async () => {
  const { test } = await testAuth.$context
  const user = await test.saveUser(
    test.createUser({
      email: `checks-${randomBytes(4).toString('hex')}@users.invalid`,
      name: PLACEHOLDER_NAME,
    }),
  )
  userIds.push(user.id)
  const headers = await test.getAuthHeaders({ userId: user.id })
  return { userId: user.id, cookie: headers.get('cookie')! }
}
const sessionsOf = async (userId: string) =>
  (await pool.query('SELECT 1 FROM session WHERE user_id = $1', [userId])).rowCount

describe('return addresses on POST /sign-in/social (#882)', () => {
  it.each([
    ['callbackURL', 'INVALID_CALLBACK_URL'],
    ['errorCallbackURL', 'INVALID_ERROR_CALLBACK_URL'],
    ['newUserCallbackURL', 'INVALID_NEW_USER_CALLBACK_URL'],
  ])('a foreign %s is refused, and a local path is accepted', async (field, code) => {
    for (const foreign of [`${FOREIGN}/join`, '//evil.example/join']) {
      const res = await post('/sign-in/social', { provider: 'google', [field]: foreign })
      expect(await refusal(res)).toEqual([403, code])
    }
    const local = await post('/sign-in/social', { provider: 'google', [field]: '/join' })
    expect(local.status).toBe(200)
    expect(((await local.json()) as { url: string }).url).toMatch(
      /^https:\/\/accounts\.google\.com/,
    )
  })
})

describe('cross-site POSTs that carry the session cookie (#882)', () => {
  it.each([
    ['/sign-in/social', { provider: 'google', callbackURL: '/join' }, 1],
    ['/sign-out', {}, 0],
  ])('%s is refused from a foreign origin, and works from ours', async (path, body, left) => {
    const { userId, cookie } = await signIn()
    const res = await post(path, body, { cookie, origin: FOREIGN })
    expect(await refusal(res)).toEqual([403, 'INVALID_ORIGIN'])
    expect(res.headers.getSetCookie()).toEqual([])
    expect(await sessionsOf(userId)).toBe(1)
    expect((await post(path, body, { cookie })).status).toBe(200)
    expect(await sessionsOf(userId)).toBe(left)
  })
})

describe('GET /callback/google (#882)', () => {
  const profile = {
    sub: `g-checks-${run}`,
    email: `checks-${run}@example.test`,
    email_verified: true,
    name: 'Sam Real',
  }
  const idToken = [{ alg: 'none' }, profile, 'sig']
    .map((p) => Buffer.from(typeof p === 'string' ? p : JSON.stringify(p)).toString('base64url'))
    .join('.')
  const saved = async () => {
    const { rows } = await pool.query<{ id: string; sessions: number }>(
      `SELECT u.id, count(s.id)::int AS sessions FROM "user" u LEFT JOIN session s ON s.user_id = u.id
       WHERE u.email = $1 GROUP BY u.id`,
      [googleProfileToUser(profile, hmacKey).email],
    )
    return rows
  }

  it('a valid state without its cookie signs nobody in; with the cookie it does', async () => {
    fetchStub.mockImplementation(async () =>
      Response.json({ access_token: 'provider-access-token', id_token: idToken }),
    )
    const started = await post('/sign-in/social', { provider: 'google', callbackURL: '/join' })
    const { url } = (await started.json()) as { url: string }
    const state = new URL(url).searchParams.get('state')!
    const stateCookie = started.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ')
    const callback = (headers: Record<string, string>) =>
      auth.handler(
        new Request(`${APP}/api/auth/callback/google?code=test-code&state=${state}`, { headers }),
      )

    const refused = await callback({})
    expect(refused.status).toBe(302)
    expect(refused.headers.get('location')).toBe(`${APP}${SIGN_IN_ERROR_PATH}?error=state_mismatch`)
    expect(refused.headers.getSetCookie().join()).not.toContain('session_token')
    expect(fetchStub).not.toHaveBeenCalled()
    expect(await saved()).toEqual([])

    const accepted = await callback({ cookie: stateCookie })
    expect(accepted.headers.get('location')).toBe('/join')
    const users = await saved()
    userIds.push(...users.map((u) => u.id))
    expect(users).toEqual([{ id: expect.any(String), sessions: 1 }])
  })
})

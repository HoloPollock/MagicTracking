import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { createServer } from 'node:net'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  adminArchetypeCatalogResponseSchema,
  createArchetypeResponseSchema,
  listArchetypesResponseSchema,
  mergeArchetypeResponseSchema,
  renameArchetypeResponseSchema,
} from '../../shared/contracts/archetypes'
import { bootstrapResponseSchema, updateNameResponseSchema } from '../../shared/contracts/bootstrap'
import { deckSchema, listDecksResponseSchema } from '../../shared/contracts/decks'
import {
  matchListResponseSchema,
  matchResponseSchema,
  matchSchema,
} from '../../shared/contracts/matches'
import { listSeasonsResponseSchema, seasonResponseSchema } from '../../shared/contracts/seasons'
import {
  matchupsResponseSchema,
  playersResponseSchema,
  summaryResponseSchema,
} from '../../shared/contracts/reports'
import {
  createInviteResponseSchema,
  inviteListResponseSchema,
  LAST_ADMIN,
  memberListResponseSchema,
  memberSchema,
} from '../../shared/contracts/team'
import { errorBodySchema } from '../../shared/contracts/errors'
import { FLAG_KEYS } from '../../shared/flags'
import {
  CREATED_TEAMS_MAX,
  createTeamResponseSchema,
  teamsResponseSchema,
} from '../../shared/contracts/teams'
import { waitForLocks } from './db/lock-waits'
import { databaseUrl } from './db/test-database'

// Builds the app once and runs the real production server (`.output/`) on a free local port.
let server: ChildProcess
let base: string
// Everything the server writes to stderr, where h3 logs unhandled errors (#152).
let stderr = ''
// stdout and stderr together, for checks that a secret is never logged (#191).
let output = ''

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const address = probe.address()
      probe.close(() => (typeof address === 'object' && address ? resolve(address.port) : reject()))
    })
  })
}

beforeAll(async () => {
  execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], { stdio: 'ignore' })
  const port = await freePort()
  base = `http://127.0.0.1:${port}`
  server = spawn(process.execPath, ['.output/server/index.mjs'], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      // Auth needs a database and its keys; test values are generated per run, never committed.
      DATABASE_URL: databaseUrl,
      BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
      BETTER_AUTH_URL: base,
      AUTH_EMAIL_HMAC_KEY: randomBytes(32).toString('hex'),
      AUTH_TEST_MODE: '1',
      CRON_SECRET: randomBytes(32).toString('hex'),
      NODE_ENV: 'test',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  server.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString()
    output += chunk.toString()
  })
  server.stdout?.on('data', (chunk: Buffer) => (output += chunk.toString()))
  for (let i = 0; i < 100; i++) {
    if (
      await fetch(`${base}/api/v1/health`).then(
        () => true,
        () => false,
      )
    )
      return
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error('built server did not start')
}, 60_000)

afterAll(() => {
  server?.kill()
})

describe('built server', () => {
  it('has no root api/ folder, which Vercel would build as separate functions (#62)', () => {
    expect(existsSync('api')).toBe(false)
  })

  it('GET /api/v1/health returns 200 JSON with a request ID header', async () => {
    const res = await fetch(`${base}/api/v1/health`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toMatch(/^application\/json/)
    expect(res.headers.get('x-request-id')).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ status: 'ok' })
  })

  // `%zz` is no escape; `%ff` is one, but no UTF-8 text. Vercel's edge stops only the first kind.
  it.each(['/api/v1/%zz', '/api/v1/teams/%zz/bootstrap', '/api/auth/%zz', '/%zz', '/api/v1/%ff'])(
    '%s, a path that cannot be decoded, is a 404 and not a server error (#655)',
    async (path) => {
      const res = await fetch(base + path)
      expect(res.status).toBe(404)
      expect(res.headers.get('cache-control')).toBe('private, no-store')
      const { error } = errorBodySchema.parse(await res.json())
      expect(error.code).toBe('not_found')
      expect(error.requestId).toBe(res.headers.get('x-request-id'))
    },
  )

  it('GET /api/v1/health/db reports the latest migration, privately, with no other data', async () => {
    const res = await fetch(`${base}/api/v1/health/db`)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const body = (await res.json()) as Record<string, unknown>
    expect(Object.keys(body).sort()).toEqual(['migration', 'status'])
    expect(body.status).toBe('ok')
    expect(body.migration).toEqual({
      id: expect.stringMatching(/^[0-9a-f]{64}$/),
      createdAt: expect.any(String),
    })
  })

  it.each(['/api/v1/does-not-exist', '/api/auth/nope/deep'])(
    'GET %s returns a JSON 404 in the error format, even when HTML is accepted',
    async (path) => {
      const res = await fetch(base + path, { headers: { accept: 'text/html' } })
      expect(res.status).toBe(404)
      expect(res.headers.get('content-type')).toMatch(/^application\/json/)
      const requestId = res.headers.get('x-request-id')
      expect(res.headers.get('cache-control')).toBe('private, no-store')
      expect(await res.json()).toEqual({
        error: { code: 'not_found', message: 'No such API route', requestId },
      })
    },
  )

  it('expected 4xx errors return their status without being logged as unhandled (#152)', async () => {
    const before = stderr
    expect((await fetch(`${base}/api/v1/teams/${randomUUID()}/bootstrap`)).status).toBe(401)
    expect((await fetch(`${base}/api/v1/does-not-exist`)).status).toBe(404)
    const crossSite = await fetch(`${base}/api/v1/join`, {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
    })
    expect(crossSite.status).toBe(403)
    // stderr arrives asynchronously; give a late log line time to land.
    await new Promise((r) => setTimeout(r, 100))
    expect(stderr.slice(before.length)).toBe('')
  })

  it('GET /api/v1/cron/purge-expired is closed without the scheduler secret (#263)', async () => {
    // The 200 path is covered by purge.test.ts; running it here would purge the shared database.
    for (const headers of [{}, { authorization: 'Bearer wrong' }]) {
      const res = await fetch(`${base}/api/v1/cron/purge-expired`, { headers })
      expect(res.status).toBe(401)
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('unauthenticated')
    }
  })

  it('test-mode sign-in sets an HttpOnly, SameSite session cookie that resolves the user', async () => {
    const res = await fetch(`${base}/api/auth/test-sign-in`, { method: 'POST' })
    expect(res.status).toBe(200)
    const { userId } = (await res.json()) as { userId: string }
    const cookies = res.headers.getSetCookie()
    const session = cookies.find((c) => c.includes('session_token='))
    expect(session).toMatch(/HttpOnly/)
    expect(session).toMatch(/SameSite=Lax/)
    // The test server runs on plain-http 127.0.0.1, the one place Secure may be off.
    expect(session).not.toMatch(/Secure/)
    const expires = /Expires=([^;]+)/.exec(session ?? '')?.[1]
    expect(Date.parse(expires ?? '')).toBeGreaterThan(Date.now())
    const cookie = cookies.map((c) => c.split(';')[0]).join('; ')
    const me = await fetch(`${base}/api/auth/get-session`, { headers: { cookie } })
    expect(((await me.json()) as { user?: { id: string } }).user?.id).toBe(userId)
    const anonymous = await fetch(`${base}/api/auth/get-session`)
    expect(await anonymous.json()).toBeNull()
  })

  it.each(['/api/auth/update-user', '/api/auth/link-social', '/api/auth/sign-up/email'])(
    'Better Auth routes the app does not use are a JSON 404: %s',
    async (path) => {
      const res = await fetch(base + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Real Name' }),
      })
      expect(res.status).toBe(404)
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('not_found')
    },
  )

  describe('GET /api/v1/bootstrap', () => {
    const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 })
    const teamId = randomUUID()
    const userIds: string[] = []
    afterAll(async () => {
      await pool.query('DELETE FROM membership WHERE team_id = $1', [teamId])
      await pool.query('DELETE FROM "user" WHERE id = ANY($1)', [userIds])
      await pool.query('DELETE FROM team WHERE id = $1', [teamId])
      await pool.end()
    })

    const signIn = async () => {
      const res = await fetch(`${base}/api/auth/test-sign-in`, { method: 'POST' })
      const { userId } = (await res.json()) as { userId: string }
      userIds.push(userId)
      const cookie = res.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ')
      return {
        userId,
        cookie,
        get: () => fetch(`${base}/api/v1/teams/${teamId}/bootstrap`, { headers: { cookie } }),
      }
    }
    const errorCode = async (res: Response) =>
      ((await res.json()) as { error: { code: string } }).error.code

    it('no session → 401 unauthenticated, not cacheable', async () => {
      const res = await fetch(`${base}/api/v1/teams/${teamId}/bootstrap`)
      expect(res.status).toBe(401)
      expect(res.headers.get('cache-control')).toBe('private, no-store')
      expect(await errorCode(res)).toBe('unauthenticated')
    })

    it('signed in with no membership → 404 not_found, then a removed one → 403 access_removed', async () => {
      const { userId, get } = await signIn()
      let res = await get()
      expect(res.status).toBe(404)
      expect(await errorCode(res)).toBe('not_found')
      await pool.query('INSERT INTO team (id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
        teamId,
        'Bootstrap e2e',
      ])
      await pool.query(
        `INSERT INTO membership (team_id, user_id, display_name, status, removed_at)
         VALUES ($1, $2, 'Test Removed', 'removed', now())`,
        [teamId, userId],
      )
      res = await get()
      expect(res.status).toBe(403)
      expect(await errorCode(res)).toBe('access_removed')
    })

    it('GET /api/v1/access is gone: an active member gets the unknown-route 404 (#482)', async () => {
      const { userId, cookie } = await signIn()
      await pool.query('INSERT INTO team (id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
        teamId,
        'Bootstrap e2e',
      ])
      await pool.query(
        `INSERT INTO membership (team_id, user_id, display_name) VALUES ($1, $2, 'Test Member')`,
        [teamId, userId],
      )
      const res = await fetch(`${base}/api/v1/access`, { headers: { cookie } })
      expect(res.status).toBe(404)
      expect(await errorCode(res)).toBe('not_found')
    })

    it('team-path 401, 404, and 403 carry a request ID and are not logged as unhandled (#476)', async () => {
      const stranger = await signIn()
      const removed = await signIn()
      await pool.query('INSERT INTO team (id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
        teamId,
        'Bootstrap e2e',
      ])
      await pool.query(
        `INSERT INTO membership (team_id, user_id, display_name, status, removed_at)
         VALUES ($1, $2, 'Test Removed', 'removed', now())`,
        [teamId, removed.userId],
      )
      const before = stderr
      const cases: [string, string, number, string][] = [
        [teamId, '', 401, 'unauthenticated'],
        [randomUUID(), stranger.cookie, 404, 'not_found'],
        [teamId, removed.cookie, 403, 'access_removed'],
      ]
      for (const [team, cookie, status, code] of cases) {
        const res = await fetch(`${base}/api/v1/teams/${team}/bootstrap`, { headers: { cookie } })
        expect([res.status, await errorCode(res)]).toEqual([status, code])
        expect(res.headers.get('x-request-id')).toMatch(/^[A-Za-z0-9_-]{22}$/)
      }
      // stderr arrives asynchronously; give a late log line time to land.
      await new Promise((r) => setTimeout(r, 100))
      expect(stderr.slice(before.length)).toBe('')
    })

    it('a cross-site POST to a team route is refused by the origin check before membership (#476)', async () => {
      const stranger = await signIn()
      const post = (team: string, cookie = '') =>
        fetch(`${base}/api/v1/teams/${team}/matches`, {
          method: 'POST',
          headers: { origin: 'https://evil.example', cookie, 'content-type': 'application/json' },
          body: '{}',
        })
      // Signed out: 403 from the origin check, not the membership check's 401.
      let res = await post(teamId)
      expect([res.status, await errorCode(res)]).toEqual([403, 'forbidden'])
      // Signed in to a team they aren't in: a membership read would answer 404 not_found, so a
      // 403 forbidden proves the request was refused before the membership lookup ran.
      res = await post(randomUUID(), stranger.cookie)
      expect([res.status, await errorCode(res)]).toEqual([403, 'forbidden'])
    })

    it('an active member gets their view, privately, with no email or provider data', async () => {
      const { userId, get } = await signIn()
      await pool.query('INSERT INTO team (id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
        teamId,
        'Bootstrap e2e',
      ])
      await pool.query(
        `INSERT INTO membership (team_id, user_id, display_name) VALUES ($1, $2, 'Test Member')`,
        [teamId, userId],
      )
      const res = await get()
      expect(res.status).toBe(200)
      expect(res.headers.get('cache-control')).toBe('private, no-store')
      const text = await res.text()
      const body = bootstrapResponseSchema.parse(JSON.parse(text))
      expect(body.viewer).toMatchObject({ displayName: 'Test Member', role: 'member' })
      expect(body.team).toEqual({ name: 'Bootstrap e2e' })
      expect(body).toMatchObject({ decks: [], rememberedDeckId: null, archetypes: [] })
      // Every declared flag, off with no flag rows.
      expect(body.flags).toEqual(Object.fromEntries(FLAG_KEYS.map((k) => [k, false])))
      expect(text).not.toMatch(/@|users\.invalid|token/i)
    })

    it('a flagged route is the unknown-route 404 when off and works when on (#283)', async () => {
      const { userId, cookie, get } = await signIn()
      await pool.query('INSERT INTO team (id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
        teamId,
        'Bootstrap e2e',
      ])
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO membership (team_id, user_id, display_name) VALUES ($1, $2, 'Test Flag')
         RETURNING id`,
        [teamId, userId],
      )
      const flagged = () =>
        fetch(`${base}/api/v1/test-flag?teamId=${teamId}`, { headers: { cookie } })

      const off = await flagged()
      expect(off.status).toBe(404)
      expect(off.headers.get('content-type')).toMatch(/^application\/json/)
      const unknown = await fetch(`${base}/api/v1/does-not-exist`, { headers: { cookie } })
      const strip = async (res: Response) => {
        const body = (await res.json()) as { error: { requestId: string } }
        expect(body.error.requestId).toBe(res.headers.get('x-request-id'))
        return { error: { ...body.error, requestId: 'x' } }
      }
      expect(await strip(off)).toEqual(await strip(unknown))

      await pool.query(
        `INSERT INTO feature_flag (key, scope, membership_id, enabled) VALUES ('example', 'membership', $1, true)`,
        [rows[0]?.id],
      )
      const on = await flagged()
      expect(on.status).toBe(200)
      expect(await on.json()).toEqual({ ok: true })
      expect(bootstrapResponseSchema.parse(await (await get()).json()).flags.example).toBe(true)
    })
  })

  describe('POST /api/v1/matches (#122)', () => {
    const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 })
    const teamId = randomUUID()
    const archetypeId = randomUUID()
    const deckId = randomUUID()
    let userId = ''
    let cookie = ''
    let savedId = ''
    afterAll(async () => {
      await pool.query(
        'DELETE FROM idempotency_record WHERE actor_membership_id IN (SELECT id FROM membership WHERE team_id = $1)',
        [teamId],
      )
      for (const table of ['match', 'deck', 'archetype', 'membership']) {
        await pool.query(`DELETE FROM ${table} WHERE team_id = $1`, [teamId])
      }
      await pool.query('DELETE FROM team WHERE id = $1', [teamId])
      await pool.query('DELETE FROM "user" WHERE id = $1', [userId])
      await pool.end()
    })

    const post = (body: unknown, cookie = '', headers: Record<string, string> = {}) =>
      fetch(`${base}/api/v1/teams/${teamId}/matches`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: base, cookie, ...headers },
        body: JSON.stringify(body),
      })
    const body = {
      deckId,
      opponent: { kind: 'unknown' },
      result: { mode: 'games', games: ['W', 'W'] },
      idempotencyKey: randomUUID(),
    }

    it('no session → 401', async () => {
      expect((await post(body)).status).toBe(401)
    })

    it('GET /api/v1/matches needs a session', async () => {
      expect((await fetch(`${base}/api/v1/teams/${teamId}/matches`)).status).toBe(401)
    })

    it('saves once with 201, replays the same 201, and rejects a missing opponent', async () => {
      const signIn = await fetch(`${base}/api/auth/test-sign-in`, { method: 'POST' })
      userId = ((await signIn.json()) as { userId: string }).userId
      cookie = signIn.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ')
      await pool.query('INSERT INTO team (id, name) VALUES ($1, $2)', [teamId, 'Matches e2e'])
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO membership (team_id, user_id, display_name) VALUES ($1, $2, 'Test Logger') RETURNING id`,
        [teamId, userId],
      )
      await pool.query(
        `INSERT INTO archetype (id, team_id, format, display_name, normalized_name, canonical_id)
         VALUES ($1, $2, 'pioneer', 'Rakdos', 'rakdos', $1)`,
        [archetypeId, teamId],
      )
      await pool.query(
        `INSERT INTO deck (id, team_id, owner_membership_id, name, format, archetype_id)
         VALUES ($1, $2, $3, 'Rakdos', 'pioneer', $4)`,
        [deckId, teamId, rows[0]?.id, archetypeId],
      )
      const first = await post(body, cookie)
      expect(first.status).toBe(201)
      expect(first.headers.get('cache-control')).toBe('private, no-store')
      const saved = matchSchema.parse(await first.json())
      savedId = saved.id
      expect(saved).toMatchObject({
        format: 'pioneer',
        outcome: 'W',
        opponent: { kind: 'unknown' },
      })
      const again = await post(body, cookie)
      expect(again.status).toBe(201)
      expect(((await again.json()) as { id: string }).id).toBe(saved.id)
      // The recent list (#141) shows it as the caller's own, privately; a bad cursor is 422.
      const listed = await fetch(`${base}/api/v1/teams/${teamId}/matches?view=team`, {
        headers: { cookie },
      })
      expect(listed.status).toBe(200)
      expect(listed.headers.get('cache-control')).toBe('private, no-store')
      const page = matchListResponseSchema.parse(await listed.json())
      expect(page.items.map((i) => [i.id, i.isOwn])).toEqual([[saved.id, true]])
      expect(page.nextCursor).toBeNull()
      const badCursor = await fetch(`${base}/api/v1/teams/${teamId}/matches?cursor=nope`, {
        headers: { cookie },
      })
      expect(badCursor.status).toBe(422)
      // Trusted origin (#129 QA): a cross-site page cannot save with the member's cookie.
      const fresh = { ...body, idempotencyKey: randomUUID() }
      for (const [headers, status, code] of [
        [{ origin: 'https://evil.example' }, 403, 'forbidden'],
        [{ origin: '' }, 403, 'forbidden'],
        [{ 'content-type': 'text/plain' }, 422, 'validation_failed'],
      ] as const) {
        const res = await post(fresh, cookie, headers)
        expect(res.status).toBe(status)
        expect(((await res.json()) as { error: { code: string } }).error.code).toBe(code)
      }
      // Without Origin, only a browser-attested same-origin fetch passes.
      const noOrigin = (site: string) =>
        fetch(`${base}/api/v1/teams/${teamId}/matches`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie, 'sec-fetch-site': site },
          body: JSON.stringify(fresh),
        })
      expect((await noOrigin('cross-site')).status).toBe(403)
      expect((await noOrigin('same-origin')).status).toBe(201)
      expect(
        await pool
          .query('SELECT 1 FROM idempotency_record WHERE key = $1', [fresh.idempotencyKey])
          .then((r) => r.rowCount),
      ).toBe(1)
      // Server-derived fields from the client are refused, and so is a missing opponent.
      for (const bad of [
        { ...body, format: 'modern' },
        { ...body, opponent: undefined },
      ]) {
        const res = await post(bad, cookie)
        expect(res.status).toBe(422)
        expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
          'validation_failed',
        )
      }
    })

    it('a NUL character in a name or note is a 422 on that field, and saves nothing (#674)', async () => {
      const rows = async () =>
        (
          await pool.query(
            `SELECT (SELECT count(*) FROM match WHERE team_id = $1) AS matches,
               (SELECT count(*) FROM deck WHERE team_id = $1) AS decks,
               (SELECT count(*) FROM archetype WHERE team_id = $1) AS archetypes`,
            [teamId],
          )
        ).rows
      const before = await rows()
      for (const [path, field, input] of [
        ['archetypes', 'displayName', { format: 'pioneer' }],
        ['decks', 'name', { format: 'pioneer', archetypeId }],
        ['matches', 'note', { ...body, idempotencyKey: randomUUID() }],
      ] as const) {
        const res = await fetch(`${base}/api/v1/teams/${teamId}/${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: base, cookie },
          body: JSON.stringify({ ...input, [field]: 'a\0b' }),
        })
        expect(res.status, path).toBe(422)
        const { error } = errorBodySchema.parse(await res.json())
        expect(error.code).toBe('validation_failed')
        expect(Object.keys(error.fieldErrors ?? {})).toEqual([field])
      }
      expect(await rows()).toEqual(before)
    })

    it('GET, PATCH, and DELETE /api/v1/matches/:id: 401, 200, 409, cross-site 403, 204, then 404 (#173, #174)', async () => {
      const one = (method = 'GET', headers: Record<string, string> = { origin: base, cookie }) =>
        fetch(`${base}/api/v1/teams/${teamId}/matches/${savedId}`, { method, headers })
      expect((await one('GET', {})).status).toBe(401)
      expect((await one('DELETE', { origin: base })).status).toBe(401)
      const got = await one()
      expect(got.status).toBe(200)
      expect(got.headers.get('cache-control')).toBe('private, no-store')
      expect(matchResponseSchema.parse(await got.json())).toMatchObject({
        id: savedId,
        isOwn: true,
      })
      // PATCH (#174): signed out 401, server-derived fields 422, edit 200, stale version 409.
      const version = matchResponseSchema.parse(await (await one()).json()).version
      const patch = (b: object, headers: Record<string, string> = { origin: base, cookie }) =>
        fetch(`${base}/api/v1/teams/${teamId}/matches/${savedId}`, {
          method: 'PATCH',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify(b),
        })
      const edit = {
        opponent: { kind: 'unknown' },
        result: { mode: 'match_only', outcome: 'L' },
        version,
      }
      expect((await patch(edit, { origin: base })).status).toBe(401)
      for (const extra of [{ deckId: savedId }, { format: 'modern' }, { loggedAt: 'x' }]) {
        const res = await patch({ ...edit, ...extra })
        expect(res.status).toBe(422)
        expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
          'validation_failed',
        )
      }
      // `matchDetails` is off here (#549): the unknown-route 404, and the version stays usable.
      const flagged = await patch({ ...edit, platform: 'paper' })
      expect(flagged.status).toBe(404)
      expect(((await flagged.json()) as { error: { message: string } }).error.message).toBe(
        'No such API route',
      )
      const edited = await patch(edit)
      expect(edited.status).toBe(200)
      expect(matchResponseSchema.parse(await edited.json())).toMatchObject({
        id: savedId,
        mode: 'match_only',
        games: [],
        outcome: 'L',
        opponent: { kind: 'unknown' },
        note: null,
        version: version + 1,
        isOwn: true,
      })
      const stale = await patch(edit)
      expect(stale.status).toBe(409)
      expect(((await stale.json()) as { error: { code: string } }).error.code).toBe('stale_edit')
      expect((await one('DELETE', { origin: 'https://evil.example', cookie })).status).toBe(403)
      expect((await one()).status).toBe(200)
      const deleted = await one('DELETE')
      expect(deleted.status).toBe(204)
      expect(await deleted.text()).toBe('')
      const gone = await one()
      expect(gone.status).toBe(404)
      expect(((await gone.json()) as { error: { code: string } }).error.code).toBe('not_found')
      // A retry of the original create does not bring it back.
      const replay = await post(body, cookie)
      expect(replay.status).toBe(404)
      expect(((await replay.json()) as { error: { code: string } }).error.code).toBe('not_found')
      // A removed member gets access_removed from every method.
      await pool.query(
        `UPDATE membership SET status = 'removed', removed_at = now() WHERE user_id = $1`,
        [userId],
      )
      for (const method of ['GET', 'PATCH', 'DELETE']) {
        const res = await one(method)
        expect(res.status).toBe(403)
        expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
          'access_removed',
        )
      }
    })
  })

  describe('member routes (#192)', () => {
    const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 })
    const teamId = randomUUID()
    const userIds: string[] = []
    afterAll(async () => {
      await pool.query('DELETE FROM membership WHERE team_id = $1', [teamId])
      await pool.query('DELETE FROM team WHERE id = $1', [teamId])
      await pool.query('DELETE FROM "user" WHERE id = ANY($1)', [userIds])
      await pool.end()
    })
    const signIn = async (role: string) => {
      const res = await fetch(`${base}/api/auth/test-sign-in`, { method: 'POST' })
      const { userId } = (await res.json()) as { userId: string }
      userIds.push(userId)
      const cookie = res.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ')
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO membership (team_id, user_id, display_name, role)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [teamId, userId, `Test ${role}`, role],
      )
      const send = (method: string, path: string, body?: unknown) =>
        fetch(`${base}/api/v1/teams/${teamId}${path}`, {
          method,
          headers: { 'content-type': 'application/json', origin: base, cookie },
          body: body === undefined ? null : JSON.stringify(body),
        })
      return { id: rows[0]!.id, send }
    }
    const errorOf = async (res: Response) =>
      [res.status, ((await res.json()) as { error: { code: string } }).error.code].join(' ')

    it('signed out → 401 on both routes', async () => {
      expect((await fetch(`${base}/api/v1/teams/${teamId}/members`)).status).toBe(401)
      const res = await fetch(`${base}/api/v1/teams/${teamId}/members/${randomUUID()}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', origin: base },
        body: JSON.stringify({ role: 'admin' }),
      })
      expect(res.status).toBe(401)
    })

    it('roster for members, role changes for admins, and removal signs the member out', async () => {
      await pool.query('INSERT INTO team (id, name) VALUES ($1, $2)', [teamId, 'Members e2e'])
      const admin = await signIn('admin')
      const member = await signIn('member')
      const roster = memberListResponseSchema.parse(
        await (await member.send('GET', '/members')).json(),
      )
      expect(roster.members.map((m) => [m.displayName, m.isSelf])).toEqual([
        ['Test admin', false],
        ['Test member', true],
      ])
      expect(
        await errorOf(await member.send('PATCH', `/members/${admin.id}`, { role: 'member' })),
      ).toBe('403 forbidden')
      expect(
        await errorOf(await admin.send('PATCH', `/members/${member.id}`, { role: 'owner' })),
      ).toBe('422 validation_failed')
      expect(
        await errorOf(await admin.send('PATCH', `/members/${admin.id}`, { role: 'member' })),
      ).toBe('422 validation_failed')
      expect(await errorOf(await admin.send('PATCH', '/members/nope', { role: 'member' }))).toBe(
        '404 not_found',
      )
      const promoted = await admin.send('PATCH', `/members/${member.id}`, { role: 'team_sharer' })
      expect(promoted.status).toBe(200)
      expect(memberSchema.parse(await promoted.json()).role).toBe('team_sharer')
      const removed = await admin.send('PATCH', `/members/${member.id}`, { status: 'removed' })
      expect(removed.status).toBe(200)
      // Their session is gone, so the old cookie gets no data.
      for (const [method, path] of [
        ['GET', '/members'],
        ['PATCH', `/members/${admin.id}`],
      ] as const) {
        const res = await member.send(
          method,
          path,
          method === 'PATCH' ? { role: 'member' } : undefined,
        )
        expect(['401 unauthenticated', '403 access_removed']).toContain(await errorOf(res))
      }
      const restored = await admin.send('PATCH', `/members/${member.id}`, { status: 'active' })
      expect(memberSchema.parse(await restored.json())).toMatchObject({
        status: 'active',
        role: 'member',
      })
    })

    it('a removed member with a live session gets access_removed', async () => {
      const gone = await signIn('member')
      await pool.query(
        `UPDATE membership SET status = 'removed', removed_at = now() WHERE id = $1`,
        [gone.id],
      )
      expect(await errorOf(await gone.send('GET', '/members'))).toBe('403 access_removed')
      expect(
        await errorOf(await gone.send('PATCH', `/members/${gone.id}`, { status: 'active' })),
      ).toBe('403 access_removed')
    })
  })

  describe('invite routes (#191)', () => {
    const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 })
    const teamId = randomUUID()
    let userId = ''
    afterAll(async () => {
      for (const table of ['invite', 'membership']) {
        await pool.query(`DELETE FROM ${table} WHERE team_id = $1`, [teamId])
      }
      await pool.query('DELETE FROM team WHERE id = $1', [teamId])
      await pool.query('DELETE FROM "user" WHERE id = $1', [userId])
      await pool.end()
    })

    it('signed out → 401 on all three routes', async () => {
      const id = randomUUID()
      for (const [method, path] of [
        ['POST', '/invites'],
        ['GET', '/invites'],
        ['DELETE', `/invites/${id}`],
      ] as const) {
        const res = await fetch(`${base}/api/v1/teams/${teamId}${path}`, {
          method,
          headers: { 'content-type': 'application/json', origin: base },
          body: method === 'POST' ? JSON.stringify({ expiresIn: 'never' }) : null,
        })
        expect(res.status).toBe(401)
      }
    })

    it('a sharer creates (201), lists, and revokes (204); the token never reaches the logs', async () => {
      const signIn = await fetch(`${base}/api/auth/test-sign-in`, { method: 'POST' })
      userId = ((await signIn.json()) as { userId: string }).userId
      const cookie = signIn.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ')
      await pool.query('INSERT INTO team (id, name) VALUES ($1, $2)', [teamId, 'Invites e2e'])
      await pool.query(
        `INSERT INTO membership (team_id, user_id, display_name, role)
         VALUES ($1, $2, 'Test Sharer', 'team_sharer')`,
        [teamId, userId],
      )
      const send = (method: string, path: string, body?: unknown) =>
        fetch(`${base}/api/v1/teams/${teamId}${path}`, {
          method,
          headers: { 'content-type': 'application/json', origin: base, cookie },
          body: body === undefined ? null : JSON.stringify(body),
        })
      const created = await send('POST', '/invites', { expiresIn: 'seven_days' })
      expect(created.status).toBe(201)
      expect(created.headers.get('cache-control')).toBe('private, no-store')
      const invite = createInviteResponseSchema.parse(await created.json())
      expect((await send('POST', '/invites', { expiresIn: 'forever' })).status).toBe(422)
      expect((await send('POST', '/invites', {})).status).toBe(422)
      const list = inviteListResponseSchema.parse(await (await send('GET', '/invites')).json())
      expect(list.invites.map((i) => i.id)).toEqual([invite.id])
      expect((await send('DELETE', `/invites/${invite.id}`)).status).toBe(204)
      expect((await send('DELETE', `/invites/${invite.id}`)).status).toBe(204)
      expect((await send('DELETE', '/invites/nope')).status).toBe(404)
      await new Promise((r) => setTimeout(r, 100))
      expect(output).not.toContain(invite.token)
      // A removed member gets access_removed from every route.
      await pool.query(
        `UPDATE membership SET status = 'removed', removed_at = now() WHERE user_id = $1`,
        [userId],
      )
      for (const [method, path] of [
        ['POST', '/invites'],
        ['GET', '/invites'],
        ['DELETE', `/invites/${invite.id}`],
      ] as const) {
        const res = await send(method, path, method === 'POST' ? { expiresIn: 'never' } : undefined)
        expect(res.status).toBe(403)
        expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
          'access_removed',
        )
      }
    })
  })

  describe('invite redemption across sign-in (#204)', () => {
    const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 })
    const teamId = randomUUID()
    const userIds: string[] = []
    afterAll(async () => {
      for (const table of ['invite', 'membership']) {
        await pool.query(`DELETE FROM ${table} WHERE team_id = $1`, [teamId])
      }
      await pool.query('DELETE FROM team WHERE id = $1', [teamId])
      await pool.query('DELETE FROM "user" WHERE id = ANY($1)', [userIds])
      await pool.end()
    })
    const cookiesOf = (res: Response) => res.headers.getSetCookie().map((c) => c.split(';')[0])
    const signIn = async () => {
      const res = await fetch(`${base}/api/auth/test-sign-in`, { method: 'POST' })
      userIds.push(((await res.json()) as { userId: string }).userId)
      return cookiesOf(res).join('; ')
    }
    const post = (path: string, body: unknown, cookie = '', origin = base) =>
      fetch(`${base}/api/v1${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin, cookie },
        body: JSON.stringify(body),
      })

    it('preview sets the join state; after sign-in, POST /join { displayName } redeems it and clears it', async () => {
      const sharerCookie = await signIn()
      await pool.query('INSERT INTO team (id, name) VALUES ($1, $2)', [teamId, 'Join e2e'])
      await pool.query(
        `INSERT INTO membership (team_id, user_id, display_name, role)
         VALUES ($1, $2, 'Test Sharer', 'team_sharer')`,
        [teamId, userIds[0]],
      )
      const created = await post(
        `/teams/${teamId}/invites`,
        { expiresIn: 'seven_days' },
        sharerCookie,
      )
      const { token } = createInviteResponseSchema.parse(await created.json())

      const preview = await post('/invites/preview', { token })
      expect(await preview.json()).toEqual({ status: 'valid', teamName: 'Join e2e' })
      const [joinCookie] = preview.headers.getSetCookie()
      expect(joinCookie).toMatch(
        /^mt_join=[^;]+; Max-Age=600; Path=\/api\/v1\/join; HttpOnly; SameSite=Lax$/i,
      )
      expect(joinCookie).not.toContain(token)
      const joinState = joinCookie!.split(';')[0]!
      // An invalid preview sets nothing.
      const bad = await post('/invites/preview', { token: 'x'.repeat(43) })
      expect(bad.headers.getSetCookie()).toEqual([])

      // Signed out: 401, and the join state survives for after sign-in.
      const anonymous = await post('/join', { displayName: 'Jo' }, joinState)
      expect(anonymous.status).toBe(401)
      expect(anonymous.headers.getSetCookie()).toEqual([])

      const cookie = `${await signIn()}; ${joinState}`
      // A cross-site request is refused before anything happens.
      expect(
        (await post('/join', { displayName: 'Jo' }, cookie, 'https://evil.example')).status,
      ).toBe(403)
      // #231: no name → 422 on displayName, nothing created, and the join state survives.
      const nameless = await post('/join', {}, cookie)
      expect(nameless.status).toBe(422)
      expect(await nameless.json()).toMatchObject({
        error: { code: 'validation_failed', fieldErrors: { displayName: expect.anything() } },
      })
      expect(nameless.headers.getSetCookie()).toEqual([])
      const none = await pool.query('SELECT 1 FROM membership WHERE user_id = $1', [userIds[1]])
      expect(none.rowCount).toBe(0)
      const joined = await post('/join', { displayName: 'Jo' }, cookie)
      expect(joined.status).toBe(200)
      expect(await joined.json()).toEqual({ outcome: 'joined', teamId, teamName: 'Join e2e' })
      expect(joined.headers.getSetCookie().join()).toMatch(/^mt_join=;.*Max-Age=0/i)
      const { rows } = await pool.query(
        'SELECT role, status, display_name FROM membership WHERE user_id = $1',
        [userIds[1]],
      )
      expect(rows).toEqual([{ role: 'member', status: 'active', display_name: 'Jo' }])

      // Already signed in: the body token wins over any join state.
      const again = await post(
        '/join',
        { token, displayName: 'Jo' },
        `${cookie.split('; mt_join')[0]}; mt_join=forged`,
      )
      expect(await again.json()).toEqual({
        outcome: 'already_member',
        teamId,
        teamName: 'Join e2e',
      })
      await new Promise((r) => setTimeout(r, 100))
      expect(output).not.toContain(token)
    })

    it('a missing or forged join state is invalid and is still cleared; extra fields → 422', async () => {
      const cookie = await signIn()
      const displayName = 'Jo'
      expect(await (await post('/join', { displayName }, cookie)).json()).toEqual({
        outcome: 'invalid',
      })
      const forged = await post(
        '/join',
        { displayName },
        `${cookie}; mt_join=${randomUUID()}.1.abc`,
      )
      expect(await forged.json()).toEqual({ outcome: 'invalid' })
      expect(forged.headers.getSetCookie().join()).toMatch(/^mt_join=;/)
      expect((await post('/join', { teamId, displayName }, cookie)).status).toBe(422)
      const { rowCount } = await pool.query('SELECT 1 FROM membership WHERE user_id = $1', [
        userIds.at(-1),
      ])
      expect(rowCount).toBe(0)
    })
  })

  describe('member names (#229)', () => {
    const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 })
    const teamId = randomUUID()
    const userIds: string[] = []
    beforeAll(() => pool.query('INSERT INTO team (id, name) VALUES ($1, $2)', [teamId, 'Names']))
    afterAll(async () => {
      for (const table of ['invite', 'membership']) {
        await pool.query(`DELETE FROM ${table} WHERE team_id = $1`, [teamId])
      }
      await pool.query('DELETE FROM team WHERE id = $1', [teamId])
      await pool.query('DELETE FROM "user" WHERE id = ANY($1)', [userIds])
      await pool.end()
    })
    const signIn = async (displayName?: string, status = 'active') => {
      const res = await fetch(`${base}/api/auth/test-sign-in`, { method: 'POST' })
      const { userId } = (await res.json()) as { userId: string }
      userIds.push(userId)
      const cookie = res.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ')
      if (displayName !== undefined) {
        await pool.query(
          `INSERT INTO membership (team_id, user_id, display_name, role, status, removed_at)
           VALUES ($1, $2, $3, 'team_sharer', $4, CASE WHEN $4 = 'removed' THEN now() END)`,
          [teamId, userId, displayName, status],
        )
      }
      const send = (method: string, path: string, body: unknown, origin = base) =>
        fetch(`${base}/api/v1${path}`, {
          method,
          headers: { 'content-type': 'application/json', origin, cookie },
          body: JSON.stringify(body),
        })
      const name = async () =>
        (
          await pool.query<{ n: string }>(
            'SELECT display_name AS n FROM membership WHERE user_id = $1',
            [userId],
          )
        ).rows.map((r) => r.n)
      return { send, name }
    }
    const errorOf = async (res: Response) => {
      const { error } = (await res.json()) as {
        error: { code: string; fieldErrors?: Record<string, unknown> }
      }
      return [res.status, error.code, ...Object.keys(error.fieldErrors ?? {})].join(' ')
    }

    it('POST /join stores the required name on a new membership only; missing or bad → 422', async () => {
      const sharer = await signIn('Sharer')
      const created = await sharer.send('POST', `/teams/${teamId}/invites`, {
        expiresIn: 'seven_days',
      })
      const { token } = createInviteResponseSchema.parse(await created.json())

      const newcomer = await signIn()
      // #231: the signed-in path needs a name too.
      const nameless = await newcomer.send('POST', '/join', { token })
      expect(await errorOf(nameless)).toBe('422 validation_failed displayName')
      for (const displayName of ['   ', 'x'.repeat(41)]) {
        const res = await newcomer.send('POST', '/join', { token, displayName })
        expect(await errorOf(res)).toBe('422 validation_failed displayName')
      }
      expect(await newcomer.name()).toEqual([])
      const joined = await newcomer.send('POST', '/join', { token, displayName: '  Ana  ' })
      expect(await joined.json()).toEqual({ outcome: 'joined', teamId, teamName: 'Names' })
      expect(await newcomer.name()).toEqual(['Ana'])

      // An existing membership's name is never changed by /join.
      const again = await newcomer.send('POST', '/join', { token, displayName: 'Other' })
      expect(await again.json()).toEqual({ outcome: 'already_member', teamId, teamName: 'Names' })
      expect(await newcomer.name()).toEqual(['Ana'])
      const gone = await signIn('Gone', 'removed')
      const refused = await gone.send('POST', '/join', { token, displayName: 'Other' })
      expect(await refused.json()).toEqual({ outcome: 'access_removed', teamName: 'Names' })
      expect(await gone.name()).toEqual(['Gone'])
    })

    it('PATCH /me/name renames only the caller, and bootstrap and members show it', async () => {
      const signedOut = await fetch(`${base}/api/v1/teams/${teamId}/me/name`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', origin: base },
        body: JSON.stringify({ displayName: 'X' }),
      })
      expect(signedOut.status).toBe(401)
      const rename = { displayName: 'X' }
      expect(
        await errorOf(await (await signIn()).send('PATCH', `/teams/${teamId}/me/name`, rename)),
      ).toBe('404 not_found')
      const gone = await signIn('Gone', 'removed')
      expect(await errorOf(await gone.send('PATCH', `/teams/${teamId}/me/name`, rename))).toBe(
        '403 access_removed',
      )
      expect(await gone.name()).toEqual(['Gone'])

      const a = await signIn('Alpha')
      const b = await signIn('Bravo')
      for (const body of [{ displayName: ' ' }, { displayName: 'x'.repeat(41) }, {}]) {
        expect(await errorOf(await a.send('PATCH', `/teams/${teamId}/me/name`, body))).toBe(
          '422 validation_failed displayName',
        )
      }
      expect(
        await errorOf(
          await a.send('PATCH', `/teams/${teamId}/me/name`, { ...rename, membershipId: 'x' }),
        ),
      ).toBe('422 validation_failed body')
      expect(
        (await a.send('PATCH', `/teams/${teamId}/me/name`, rename, 'https://evil.example')).status,
      ).toBe(403)
      expect(await a.name()).toEqual(['Alpha'])

      const res = await a.send('PATCH', `/teams/${teamId}/me/name`, { displayName: ' Ada ' })
      expect(res.status).toBe(200)
      const viewer = updateNameResponseSchema.parse(await res.json())
      expect(viewer).toMatchObject({ displayName: 'Ada', role: 'team_sharer' })
      expect(await b.name()).toEqual(['Bravo'])

      const boot = bootstrapResponseSchema.parse(
        await (await a.send('GET', `/teams/${teamId}/bootstrap`, undefined)).json(),
      )
      expect(boot.viewer).toEqual(viewer)
      const roster = memberListResponseSchema.parse(
        await (await b.send('GET', `/teams/${teamId}/members`, undefined)).json(),
      )
      expect(roster.members.find((m) => m.membershipId === viewer.membershipId)?.displayName).toBe(
        'Ada',
      )
    })
  })

  describe('admin archetype routes (#206)', () => {
    const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 })
    const teamId = randomUUID()
    const ids = { burn: randomUUID(), boros: randomUUID() }
    const userIds: string[] = []
    afterAll(async () => {
      await pool.query('UPDATE archetype SET canonical_id = id WHERE team_id = $1', [teamId])
      for (const table of ['archetype', 'membership']) {
        await pool.query(`DELETE FROM ${table} WHERE team_id = $1`, [teamId])
      }
      await pool.query('DELETE FROM team WHERE id = $1', [teamId])
      await pool.query('DELETE FROM "user" WHERE id = ANY($1)', [userIds])
      await pool.end()
    })
    const member = async (role: string) => {
      const res = await fetch(`${base}/api/auth/test-sign-in`, { method: 'POST' })
      const { userId } = (await res.json()) as { userId: string }
      userIds.push(userId)
      await pool.query(
        `INSERT INTO membership (team_id, user_id, display_name, role) VALUES ($1, $2, 'T', $3)`,
        [teamId, userId, role],
      )
      const cookie = res.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ')
      return (method: string, path: string, body?: unknown, origin = base) =>
        fetch(`${base}/api/v1/teams/${teamId}${path}`, {
          method,
          headers: { 'content-type': 'application/json', origin, cookie },
          body: body === undefined ? null : JSON.stringify(body),
        })
    }
    const errorOf = async (res: Response) =>
      ((await res.json()) as { error: { code: string; fieldErrors?: object } }).error

    it('admin renames, merges, and reads the catalog; others get 403; cross-site is refused', async () => {
      await pool.query('INSERT INTO team (id, name) VALUES ($1, $2)', [teamId, 'Arch e2e'])
      for (const [id, name] of [
        [ids.burn, 'Burn'],
        [ids.boros, 'Boros'],
      ]) {
        await pool.query(
          `INSERT INTO archetype (id, team_id, format, display_name, normalized_name, canonical_id)
           VALUES ($1, $2, 'modern', $3, lower($3), $1)`,
          [id, teamId, name],
        )
      }
      const adm = await member('admin')
      for (const role of ['member', 'team_sharer']) {
        const send = await member(role)
        expect((await send('PATCH', `/archetypes/${ids.burn}`, { displayName: 'X' })).status).toBe(
          403,
        )
        const merge = await send('POST', `/archetypes/${ids.boros}/merge`, { targetId: ids.burn })
        expect(merge.status).toBe(403)
        expect((await send('GET', '/archetypes?format=modern&view=admin')).status).toBe(403)
        expect((await send('GET', '/archetypes?format=modern')).status).toBe(200)
      }
      const crossSite = await adm(
        'PATCH',
        `/archetypes/${ids.burn}`,
        { displayName: 'X' },
        'https://evil.example',
      )
      expect(crossSite.status).toBe(403)
      expect((await adm('GET', '/archetypes?format=modern&view=nope')).status).toBe(422)

      const renamed = await adm('PATCH', `/archetypes/${ids.burn}`, { displayName: 'Burn  Deck' })
      expect(renamed.status).toBe(200)
      expect(renameArchetypeResponseSchema.parse(await renamed.json()).archetype.displayName).toBe(
        'Burn Deck',
      )
      const taken = await adm('PATCH', `/archetypes/${ids.boros}`, { displayName: 'burn deck' })
      expect(taken.status).toBe(422)
      expect(await errorOf(taken)).toMatchObject({
        code: 'validation_failed',
        fieldErrors: { displayName: [{ code: 'archetype_name_taken' }] },
      })
      expect((await adm('PATCH', `/archetypes/${randomUUID()}`, { displayName: 'Y' })).status).toBe(
        404,
      )

      const self = await adm('POST', `/archetypes/${ids.boros}/merge`, { targetId: ids.boros })
      expect(self.status).toBe(422)
      const merged = await adm('POST', `/archetypes/${ids.boros}/merge`, { targetId: ids.burn })
      expect(merged.status).toBe(200)
      expect(
        mergeArchetypeResponseSchema.parse(await merged.json()).merged.map((r) => r.id),
      ).toEqual([ids.boros])
      const catalog = adminArchetypeCatalogResponseSchema.parse(
        await (await adm('GET', '/archetypes?format=modern&view=admin')).json(),
      )
      expect(catalog.archetypes).toEqual([
        {
          id: ids.burn,
          format: 'modern',
          displayName: 'Burn Deck',
          deckCount: 0,
          matchCount: 0,
          aliases: [{ id: ids.boros, displayName: 'Boros' }],
        },
      ])
    })
  })

  describe('deck routes (#93)', () => {
    const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 })
    const teamId = randomUUID()
    const archetypeId = randomUUID()
    let userId = ''
    afterAll(async () => {
      await pool.query(
        'DELETE FROM member_preference WHERE membership_id IN (SELECT id FROM membership WHERE team_id = $1)',
        [teamId],
      )
      await pool.query(
        'DELETE FROM idempotency_record WHERE actor_membership_id IN (SELECT id FROM membership WHERE team_id = $1)',
        [teamId],
      )
      for (const table of ['deck', 'archetype', 'membership']) {
        await pool.query(`DELETE FROM ${table} WHERE team_id = $1`, [teamId])
      }
      await pool.query('DELETE FROM team WHERE id = $1', [teamId])
      await pool.query('DELETE FROM "user" WHERE id = $1', [userId])
      await pool.end()
    })

    it('GET /api/v1/decks needs a session', async () => {
      expect((await fetch(`${base}/api/v1/teams/${teamId}/decks`)).status).toBe(401)
    })

    it('a member creates (201), lists, remembers (204), and deletes (204) a deck', async () => {
      const signIn = await fetch(`${base}/api/auth/test-sign-in`, { method: 'POST' })
      userId = ((await signIn.json()) as { userId: string }).userId
      const cookie = signIn.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ')
      await pool.query('INSERT INTO team (id, name) VALUES ($1, $2)', [teamId, 'Decks e2e'])
      await pool.query(
        `INSERT INTO membership (team_id, user_id, display_name) VALUES ($1, $2, 'Test Decks')`,
        [teamId, userId],
      )
      await pool.query(
        `INSERT INTO archetype (id, team_id, format, display_name, normalized_name, canonical_id)
         VALUES ($1, $2, 'standard', 'Domain', 'domain', $1)`,
        [archetypeId, teamId],
      )
      const send = (method: string, path: string, body?: unknown) =>
        fetch(`${base}/api/v1/teams/${teamId}${path}`, {
          method,
          headers: { 'content-type': 'application/json', origin: base, cookie },
          body: body === undefined ? null : JSON.stringify(body),
        })
      const body = {
        name: 'Domain',
        format: 'standard',
        archetypeId,
        idempotencyKey: crypto.randomUUID(),
      }
      const created = await send('POST', '/decks', body)
      expect(created.status).toBe(201)
      const deck = deckSchema.parse(await created.json())
      const retried = await send('POST', '/decks', body)
      expect(retried.status).toBe(201)
      expect(await retried.json()).toEqual(deck)
      const conflict = await send('POST', '/decks', { ...body, name: 'Other' })
      expect(conflict.status).toBe(409)
      expect(await conflict.json()).toMatchObject({ error: { code: 'idempotency_conflict' } })
      const list = listDecksResponseSchema.parse(await (await send('GET', '/decks')).json())
      expect(list.decks.map((x) => x.id)).toEqual([deck.id])
      expect((await send('PATCH', '/me/preferences', { lastDeckId: deck.id })).status).toBe(204)
      expect(
        (
          await send('PATCH', `/decks/${deck.id}`, {
            name: 'x',
            archetypeId,
            version: 1,
            format: 'modern',
          })
        ).status,
      ).toBe(422)
      expect((await send('DELETE', `/decks/${deck.id}`)).status).toBe(204)
      expect((await send('DELETE', `/decks/${deck.id}`)).status).toBe(404)
      // Archetypes (#93, 2 of 2): 422 without a valid format; create is 201, then 200 for the same name.
      expect((await send('GET', '/archetypes')).status).toBe(422)
      expect((await send('GET', '/archetypes?format=legacy')).status).toBe(422)
      expect((await send('GET', '/archetypes?format=standard&_=1')).status).toBe(200)
      const made = await send('POST', '/archetypes', { format: 'standard', displayName: 'Esper' })
      expect(made.status).toBe(201)
      const again = await send('POST', '/archetypes', {
        format: 'standard',
        displayName: ' esper ',
      })
      expect(again.status).toBe(200)
      expect(((await again.json()) as { created: boolean }).created).toBe(false)
      const catalog = listArchetypesResponseSchema.parse(
        await (await send('GET', '/archetypes?format=standard')).json(),
      )
      expect(catalog.archetypes.map((x) => x.displayName)).toEqual(['Domain', 'Esper'])
    })
  })

  describe('GET /api/v1/reports/* (#140)', () => {
    it('needs a session, then answers privately for a member, and 422 for a bad filter', async () => {
      expect((await fetch(`${base}/api/v1/teams/${randomUUID()}/reports/summary`)).status).toBe(401)
      const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 })
      const teamId = randomUUID()
      const signIn = await fetch(`${base}/api/auth/test-sign-in`, { method: 'POST' })
      const { userId } = (await signIn.json()) as { userId: string }
      const cookie = signIn.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ')
      try {
        await pool.query('INSERT INTO team (id, name) VALUES ($1, $2)', [teamId, 'Reports e2e'])
        await pool.query(
          `INSERT INTO membership (team_id, user_id, display_name) VALUES ($1, $2, 'Test Reports')`,
          [teamId, userId],
        )
        const get = (q: string) =>
          fetch(`${base}/api/v1/teams/${teamId}/reports/summary${q}`, { headers: { cookie } })
        const res = await get('?view=team')
        expect(res.status).toBe(200)
        expect(res.headers.get('cache-control')).toBe('private, no-store')
        expect(summaryResponseSchema.parse(await res.json())).toMatchObject({
          total: 0,
          winRate: null,
        })
        expect((await get('?view=everyone')).status).toBe(422)
        const report = (path: string) =>
          fetch(`${base}/api/v1/teams/${teamId}/reports/${path}`, { headers: { cookie } })
        const matchups = await report('matchups?groupBy=opponentArchetype&view=team')
        expect(matchups.status).toBe(200)
        expect(matchupsResponseSchema.parse(await matchups.json()).rows).toEqual([])
        // includeTeammateGames is read on every report and validated as true|false (#420).
        expect((await get('?view=team&includeTeammateGames=true')).status).toBe(200)
        expect((await report('players?includeTeammateGames=yes')).status).toBe(422)
        expect((await report('matchups?groupBy=player')).status).toBe(422)
        const players = await report('players')
        expect(players.status).toBe(200)
        expect(players.headers.get('cache-control')).toBe('private, no-store')
        expect(playersResponseSchema.parse(await players.json())).toEqual({
          rows: [],
          excludedTeammateGames: 0,
        })
        expect((await get(`?deck=${randomUUID()}`)).status).toBe(404)
      } finally {
        await pool.query('DELETE FROM membership WHERE team_id = $1', [teamId])
        await pool.query('DELETE FROM team WHERE id = $1', [teamId])
        await pool.query('DELETE FROM "user" WHERE id = $1', [userId])
        await pool.end()
      }
    })

    it('every team report leaves out teammate games unless includeTeammateGames=true (#420)', async () => {
      const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 })
      const teamId = randomUUID()
      const signIn = await fetch(`${base}/api/auth/test-sign-in`, { method: 'POST' })
      const { userId } = (await signIn.json()) as { userId: string }
      const cookie = signIn.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ')
      const [x, y, z] = [randomUUID(), randomUUID(), randomUUID()]
      const others = [`tm-${y}`, `tm-${z}`]
      const [burn, murk, elves] = [randomUUID(), randomUUID(), randomUUID()]
      const [dx, dy, dz] = [randomUUID(), randomUUID(), randomUUID()]
      try {
        await pool.query('INSERT INTO team (id, name) VALUES ($1, $2)', [teamId, 'Teammate e2e'])
        await pool.query(
          `INSERT INTO "user" (id, name, email) VALUES ($1, 'P', $1 || '@users.invalid'),
             ($2, 'P', $2 || '@users.invalid')`,
          others,
        )
        await pool.query(
          `INSERT INTO membership (id, team_id, user_id, display_name) VALUES
             ($1, $4, $5, 'X'), ($2, $4, $6, 'Y'), ($3, $4, $7, 'Z')`,
          [x, y, z, teamId, userId, ...others],
        )
        await pool.query(
          `INSERT INTO archetype (id, team_id, format, display_name, normalized_name, canonical_id)
           VALUES ($1, $4, 'modern', 'Burn', 'burn', $1), ($2, $4, 'modern', 'Murktide', 'murktide', $2),
             ($3, $4, 'modern', 'Elves', 'elves', $3)`,
          [burn, murk, elves, teamId],
        )
        await pool.query(
          `INSERT INTO deck (id, team_id, owner_membership_id, name, format, archetype_id) VALUES
             ($1, $4, $5, 'X Burn', 'modern', $8), ($2, $4, $6, 'Y Murk', 'modern', $9),
             ($3, $4, $7, 'Z Elves', 'modern', $10)`,
          [dx, dy, dz, teamId, x, y, z, burn, murk, elves],
        )
        // [reporter, deck, own archetype, outcome, opponent archetype, opponent teammate]
        const rows = [
          [x, dx, burn, 'W', murk, y], // X beat Y, logged from both sides
          [y, dy, murk, 'L', burn, x],
          [z, dz, elves, 'D', burn, x], // a teammate draw; Z played only teammates
          [x, dx, burn, 'W', murk, null],
          [y, dy, murk, 'L', null, null],
        ]
        for (const [reporter, deckId, own, outcome, opp, oppMember] of rows) {
          await pool.query(
            `INSERT INTO match (team_id, reporter_membership_id, deck_id, format, own_archetype_id,
               opponent_status, opponent_archetype_id, opponent_member_id, entry_mode, outcome)
             VALUES ($1, $2, $3, 'modern', $4, $5, $6, $7, 'match_only', $8)`,
            [teamId, reporter, deckId, own, opp ? 'known' : 'unknown', opp, oppMember, outcome],
          )
        }
        const report = async (path: string) => {
          const res = await fetch(`${base}/api/v1/teams/${teamId}/reports/${path}`, {
            headers: { cookie },
          })
          expect(res.status).toBe(200)
          return res.json()
        }
        const flag = ['', 'includeTeammateGames=false', 'includeTeammateGames=true']
        const summaries = await Promise.all(
          flag.map(async (f) =>
            summaryResponseSchema.parse(await report(`summary?view=team&${f}`)),
          ),
        )
        expect(summaries.map((s) => [s.wins, s.losses, s.draws, s.excludedTeammateGames])).toEqual([
          [1, 1, 0, 3],
          [1, 1, 0, 3],
          [2, 2, 1, 0],
        ])
        const matchups = await Promise.all(
          flag.map(async (f) => {
            const r = matchupsResponseSchema.parse(
              await report(`matchups?groupBy=ownArchetype&view=team&${f}`),
            )
            const rows = r.rows.map((g) => [
              g.group.kind === 'archetype' ? g.group.displayName : g.group.kind,
              `${g.wins}-${g.losses}-${g.draws}`,
            ])
            return { excluded: r.excludedTeammateGames, rows }
          }),
        )
        const leftOut = {
          excluded: 3,
          rows: [
            ['Burn', '1-0-0'],
            ['Murktide', '0-1-0'],
          ],
        }
        expect(matchups).toEqual([
          leftOut,
          leftOut,
          {
            excluded: 0,
            rows: [
              ['Burn', '2-0-0'],
              ['Murktide', '0-2-0'],
              ['Elves', '0-0-1'],
            ],
          },
        ])
        const players = await Promise.all(
          flag.map(async (f) => {
            const r = playersResponseSchema.parse(await report(`players?${f}`))
            const rows = r.rows.map((p) => [
              p.player.displayName,
              `${p.summary.wins}-${p.summary.losses}-${p.summary.draws}`,
            ])
            return { excluded: r.excludedTeammateGames, rows }
          }),
        )
        const playersLeftOut = {
          excluded: 3,
          rows: [
            ['X', '1-0-0'],
            ['Y', '0-1-0'],
          ],
        }
        expect(players).toEqual([
          playersLeftOut,
          playersLeftOut,
          {
            excluded: 0,
            rows: [
              ['X', '2-0-0'],
              ['Y', '0-2-0'],
              ['Z', '0-0-1'],
            ],
          },
        ])
      } finally {
        await pool.query('DELETE FROM match WHERE team_id = $1', [teamId])
        await pool.query('DELETE FROM deck WHERE team_id = $1', [teamId])
        await pool.query('DELETE FROM archetype WHERE team_id = $1', [teamId])
        await pool.query('DELETE FROM membership WHERE team_id = $1', [teamId])
        await pool.query('DELETE FROM team WHERE id = $1', [teamId])
        await pool.query('DELETE FROM "user" WHERE id = ANY($1)', [[userId, ...others]])
        await pool.end()
      }
    })
  })

  describe('session renewal (#881)', () => {
    const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 })
    const teamIds: string[] = []
    const userIds: string[] = []
    afterAll(async () => {
      await pool.query('DELETE FROM membership WHERE team_id = ANY($1)', [teamIds])
      await pool.query('DELETE FROM team WHERE id = ANY($1)', [teamIds])
      await pool.query('DELETE FROM "user" WHERE id = ANY($1)', [userIds])
      await pool.end()
    })

    const DAY = 24 * 60 * 60 * 1000
    const age = (userId: string, daysAgo: number) =>
      pool.query('UPDATE session SET expires_at = $2 WHERE user_id = $1', [
        userId,
        new Date(Date.now() + (7 - daysAgo) * DAY),
      ])
    /** A session last renewed `daysAgo` days ago. */
    const signIn = async (daysAgo: number) => {
      const res = await fetch(`${base}/api/auth/test-sign-in`, { method: 'POST' })
      const { userId } = (await res.json()) as { userId: string }
      userIds.push(userId)
      const cookie = res.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ')
      await age(userId, daysAgo)
      return { userId, cookie }
    }
    const daysLeft = async (userId: string) => {
      const { rows } = await pool.query<{ expires_at: Date }>(
        'SELECT expires_at FROM session WHERE user_id = $1',
        [userId],
      )
      return (rows[0]!.expires_at.getTime() - Date.now()) / DAY
    }
    const send = (path: string, cookie: string, body?: unknown) =>
      fetch(`${base}/api/v1${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { 'content-type': 'application/json', origin: base, cookie },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      })
    const expectRenewed = async (res: Response, session: { userId: string; cookie: string }) => {
      const renewed = res.headers.getSetCookie().filter((c) => c.includes('session_token='))
      expect(renewed).toHaveLength(1)
      const [pair, ...attributes] = renewed[0]!.split('; ')
      // The test sign-in route writes the value unencoded.
      expect(session.cookie.split('; ')).toContain(decodeURIComponent(pair!))
      expect((await send('/teams', pair!)).status).toBe(200)
      // No Secure: the test server is on plain-http 127.0.0.1. auth.test.ts covers https.
      expect(attributes.sort()).toEqual(['HttpOnly', 'Max-Age=604800', 'Path=/', 'SameSite=Lax'])
      expect(await daysLeft(session.userId)).toBeCloseTo(7, 2)
    }

    it('a route that reads the user itself renews the cookie with the row, once a day', async () => {
      const session = await signIn(1.01)
      const res = await send('/teams', session.cookie)
      expect(res.status).toBe(200)
      await expectRenewed(res, session)
      const next = await send('/teams', session.cookie)
      expect(next.status).toBe(200)
      expect(next.headers.getSetCookie()).toEqual([])
    })

    it('a route behind the team-path middleware renews it, on success and on an error', async () => {
      const session = await signIn(0)
      const created = await send('/teams', session.cookie, { name: 'Renewal', displayName: 'Me' })
      const { teamId } = createTeamResponseSchema.parse(await created.json())
      teamIds.push(teamId)
      for (const [path, status, body] of [
        [`/teams/${teamId}/bootstrap`, 200],
        [`/teams/${randomUUID()}/bootstrap`, 404],
        // The middleware and the handler both read the session here; the cookie is still sent once.
        [`/teams/${teamId}/matches`, 422, {}],
      ] as const) {
        await age(session.userId, 2)
        const res = await send(path, session.cookie, body)
        expect(res.status).toBe(status)
        await expectRenewed(res, session)
      }
    })

    it('a session renewed less than a day ago is left alone', async () => {
      const session = await signIn(0.99)
      const res = await send('/teams', session.cookie)
      expect(res.status).toBe(200)
      expect(res.headers.getSetCookie()).toEqual([])
      expect(await daysLeft(session.userId)).toBeCloseTo(6.01, 2)
    })

    it('a missing, unknown or expired session is a 401 that leaves cookies alone, so a slow old request cannot end a newer sign-in', async () => {
      const unknown = await signIn(2)
      await pool.query('DELETE FROM session WHERE user_id = $1', [unknown.userId])
      for (const path of ['/teams', `/teams/${randomUUID()}/bootstrap`]) {
        const expired = await signIn(7.01)
        for (const cookie of ['', unknown.cookie, expired.cookie]) {
          const res = await send(path, cookie)
          expect(res.status).toBe(401)
          expect(errorBodySchema.parse(await res.json()).error.code).toBe('unauthenticated')
          expect(res.headers.getSetCookie()).toEqual([])
        }
      }
    })

    it('a sign-out that lands while a request renews the session makes it a 401 (#890)', async () => {
      const session = await signIn(2)
      const signOut = await pool.connect()
      try {
        await signOut.query('BEGIN')
        await signOut.query('DELETE FROM session WHERE user_id = $1', [session.userId])
        const pending = send('/teams', session.cookie)
        await waitForLocks(drizzle(pool), 1)
        await signOut.query('COMMIT')
        const res = await pending
        expect(res.status).toBe(401)
        expect(errorBodySchema.parse(await res.json()).error.code).toBe('unauthenticated')
        expect(res.headers.getSetCookie()).toEqual([])
      } finally {
        signOut.release(true)
      }
    })

    it('a database error while renewing is still a logged 500, not a 401 (#890)', async () => {
      const session = await signIn(2)
      await pool.query(`CREATE FUNCTION refuse_renewal() RETURNS trigger LANGUAGE plpgsql
        AS $$ BEGIN RAISE EXCEPTION 'refused'; END $$`)
      await pool.query(`CREATE TRIGGER refuse_renewal BEFORE UPDATE ON session
        FOR EACH ROW EXECUTE FUNCTION refuse_renewal()`)
      try {
        const res = await send('/teams', session.cookie)
        expect(res.status).toBe(500)
        const { error } = errorBodySchema.parse(await res.json())
        expect(error.code).toBe('internal')
        expect(res.headers.getSetCookie()).toEqual([])
        await vi.waitFor(() => expect(stderr).toContain(`"requestId":"${error.requestId}"`))
      } finally {
        await pool.query('DROP FUNCTION refuse_renewal CASCADE')
      }
    })

    it('POST /join still clears mt_join on the response that renews the session', async () => {
      const session = await signIn(2)
      const res = await send('/join', `${session.cookie}; mt_join=forged`, { displayName: 'Jo' })
      expect(await res.json()).toEqual({ outcome: 'invalid' })
      await expectRenewed(res, session)
      expect(res.headers.getSetCookie()).toHaveLength(2)
      expect(res.headers.getSetCookie().join('\n')).toMatch(/^mt_join=;.*Max-Age=0/im)
    })
  })

  describe('pre-access routes (#109)', () => {
    it.each([
      ['account_not_linked', 'provider_conflict'],
      ['invalid_code', 'sign_in_failed'],
      ['', 'sign_in_failed'],
    ])(
      'sign-in error %j redirects to /login?error=%s, dropping the description',
      async (raw, code) => {
        const res = await fetch(
          `${base}/api/v1/sign-in-error?error=${raw}&error_description=sam%40example.test`,
          { redirect: 'manual' },
        )
        expect(res.status).toBe(302)
        expect(res.headers.get('location')).toBe(`/login?error=${code}`)
      },
    )

    it('GET /api/v1/teams lists no teams for a new user, who can then create one and leave it (#454, #455)', async () => {
      const send = (method: string, cookie = '') =>
        fetch(`${base}/api/v1/teams`, {
          method,
          headers: { 'content-type': 'application/json', origin: base, cookie },
          body: method === 'POST' ? JSON.stringify({ name: 'Testing', displayName: 'Me' }) : null,
        })
      expect((await send('GET')).status).toBe(401)
      expect((await send('POST')).status).toBe(401)
      const signIn = await fetch(`${base}/api/auth/test-sign-in`, { method: 'POST' })
      const cookie = signIn.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ')
      const res = await send('GET', cookie)
      expect(res.status).toBe(200)
      expect(res.headers.get('cache-control')).toBe('private, no-store')
      const body: unknown = await res.json()
      expect(body).toEqual({
        teams: [],
        flags: { example: false, matchDetails: false, seasons: false },
        removedFrom: null,
      })
      expect(teamsResponseSchema.parse(body)).toEqual(body)
      const created = await send('POST', cookie)
      expect(created.status).toBe(201)
      const mine = createTeamResponseSchema.parse(await created.json())
      expect(mine).toMatchObject({ name: 'Testing', role: 'admin', displayName: 'Me' })
      const teams = async () => teamsResponseSchema.parse(await (await send('GET', cookie)).json())
      expect((await teams()).teams).toEqual([mine])
      const left = await fetch(`${base}/api/v1/teams/${mine.teamId}/me`, {
        method: 'DELETE',
        headers: { origin: base, cookie },
      })
      expect(left.status).toBe(204)
      expect(await teams()).toMatchObject({ teams: [], removedFrom: { teamName: 'Testing' } })
    })

    it('POST /api/v1/invites/preview: unknown or truncated token → invalid; bad or oversized body → 422', async () => {
      const post = (body: string) =>
        fetch(`${base}/api/v1/invites/preview`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: base },
          body,
        })
      const res = await post(JSON.stringify({ token: 'x'.repeat(43) }))
      expect(res.status).toBe(200)
      expect(res.headers.get('cache-control')).toBe('private, no-store')
      expect(await res.json()).toEqual({ status: 'invalid' })
      for (const body of [
        '{',
        JSON.stringify({ token: 'x'.repeat(200) }),
        JSON.stringify({ token: 'x'.repeat(2000) }),
      ]) {
        const r = await post(body)
        expect(r.status).toBe(422)
        const text = await r.text()
        expect(JSON.parse(text).error.code).toBe('validation_failed')
        expect(text).not.toContain('xxxxxxxx')
      }
    })
  })

  describe('team-scoped routes under /api/v1/teams/:teamId (#448)', () => {
    const SEASON_ROUTES = [
      'GET /seasons',
      'POST /seasons',
      'PATCH /seasons/:id',
      'DELETE /seasons/:id',
      'PUT /time-zone',
    ]
    /**
     * Every team-scoped route (MULTI_TEAM §7). The single list the matrix iterates: a new
     * team-scoped route must be added here, or it fails review (QA gate). `:id` gets a random UUID.
     */
    const TEAM_ROUTES = [
      'GET /bootstrap',
      'PATCH /me/name',
      'PATCH /me/preferences',
      'GET /decks',
      'POST /decks',
      'PATCH /decks/:id',
      'DELETE /decks/:id',
      'GET /archetypes',
      'POST /archetypes',
      'PATCH /archetypes/:id',
      'POST /archetypes/:id/merge',
      'GET /matches',
      'POST /matches',
      'GET /matches/:id',
      'PATCH /matches/:id',
      'DELETE /matches/:id',
      'GET /reports/summary',
      'GET /reports/matchups',
      'GET /reports/players',
      'GET /invites',
      'POST /invites',
      'DELETE /invites/:id',
      'GET /members',
      'PATCH /members/:id',
      'DELETE /me',
      ...SEASON_ROUTES,
    ]
    const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 })
    // D exists, but the caller has no membership in it.
    const [teamA, teamB, teamC, teamD] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
    const createdTeams: string[] = []
    const userIds: string[] = []
    let cookie = ''
    beforeAll(async () => {
      const res = await fetch(`${base}/api/auth/test-sign-in`, { method: 'POST' })
      const { userId } = (await res.json()) as { userId: string }
      userIds.push(userId)
      cookie = res.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ')
      for (const [id, name] of [
        [teamA, 'Team Alpha'],
        [teamB, 'Team Bravo'],
        [teamC, 'Team Charlie'],
        [teamD, 'Team Delta'],
      ]) {
        await pool.query('INSERT INTO team (id, name) VALUES ($1, $2)', [id, name])
      }
      // Active in A and B, removed from C.
      await pool.query(
        `INSERT INTO membership (team_id, user_id, display_name, role, status, removed_at) VALUES
         ($1, $4, 'In Alpha', 'admin', 'active', NULL), ($2, $4, 'In Bravo', 'member', 'active', NULL),
         ($3, $4, 'Gone', 'member', 'removed', now())`,
        [teamA, teamB, teamC, userId],
      )
    })
    afterAll(async () => {
      const teams = [teamA, teamB, teamC, teamD, ...createdTeams]
      await pool.query(
        'DELETE FROM idempotency_record WHERE actor_membership_id IN (SELECT id FROM membership WHERE team_id = ANY($1))',
        [teams],
      )
      for (const table of ['season', 'match', 'deck', 'archetype', 'membership']) {
        await pool.query(`DELETE FROM ${table} WHERE team_id = ANY($1)`, [teams])
      }
      await pool.query('DELETE FROM team WHERE id = ANY($1)', [teams])
      await pool.query('DELETE FROM "user" WHERE id = ANY($1)', [userIds])
      await pool.end()
    })
    const call = (route: string, teamId: string | null, cookieHeader = cookie) => {
      const [method, path] = route.split(' ') as [string, string]
      const prefix = teamId === null ? '' : `/teams/${teamId}`
      return fetch(`${base}/api/v1${prefix}${path.replace(':id', randomUUID())}`, {
        method,
        headers: { 'content-type': 'application/json', origin: base, cookie: cookieHeader },
        body: method === 'GET' || method === 'DELETE' ? null : '{}',
      })
    }
    const errorOf = async (res: Response) =>
      [res.status, ((await res.json()) as { error: { code: string } }).error.code].join(' ')

    it.each(TEAM_ROUTES)(
      '%s: 401 signed out, 404 not mine or no such team, 403 removed',
      async (route) => {
        expect(await errorOf(await call(route, teamA, ''))).toBe('401 unauthenticated')
        const notMine = await call(route, randomUUID())
        const notMineBody = (await notMine.json()) as { error: { message: string } }
        expect(notMine.status).toBe(404)
        for (const teamId of [teamD, 'not-a-team']) {
          const res = await call(route, teamId)
          expect(res.status).toBe(404)
          expect(((await res.json()) as typeof notMineBody).error.message).toBe(
            notMineBody.error.message,
          )
        }
        expect(await errorOf(await call(route, teamC))).toBe('403 access_removed')
      },
    )

    it('bootstrap returns only the path team, with the rights held in it', async () => {
      for (const [teamId, team, name, isAdmin] of [
        [teamA, 'Team Alpha', 'In Alpha', true],
        [teamB, 'Team Bravo', 'In Bravo', false],
      ] as const) {
        const res = await call('GET /bootstrap', teamId)
        expect(res.status).toBe(200)
        const body = bootstrapResponseSchema.parse(await res.json())
        expect(body.team.name).toBe(team)
        expect(body.viewer.displayName).toBe(name)
        expect(body.capabilities.canManageSeasons).toBe(isAdmin)
      }
    })

    it.each(TEAM_ROUTES)(
      '%s without /teams/:teamId is the unknown-route 404 (#468)',
      async (route) => {
        const res = await call(route, null)
        expect(res.status).toBe(404)
        expect(((await res.json()) as { error: { message: string } }).error.message).toBe(
          'No such API route',
        )
      },
    )

    const send = (method: string, path: string, body?: unknown) =>
      fetch(`${base}/api/v1${path}`, {
        method,
        headers: { 'content-type': 'application/json', origin: base, cookie },
        body: body === undefined ? null : JSON.stringify(body),
      })

    it('the season routes: unknown-route 404 with `seasons` off, and working with it on (#647)', async () => {
      const seasons = `/teams/${teamA}/seasons`
      const added = { format: 'modern', name: 'Spring', startsOn: '2027-03-01' }
      const edited = { name: 'RCQ', startsOn: '2027-03-01', endsOn: null, version: 0 }
      const all = (id: string) =>
        [
          ['PUT', `/teams/${teamA}/time-zone`, { timeZone: 'America/Vancouver' }, 200],
          ['POST', seasons, added, 201],
          ['GET', seasons, undefined, 200],
          ['PATCH', `${seasons}/${id}`, edited, 200],
          ['DELETE', `${seasons}/${id}`, { version: 1 }, 204],
        ] as const
      const stored = async () =>
        (
          await pool.query(
            'SELECT time_zone, (SELECT count(*)::int FROM season WHERE team_id = t.id) AS n FROM team t WHERE id = $1',
            [teamA],
          )
        ).rows
      expect(
        all('')
          .map(([method]) => method)
          .sort(),
      ).toEqual(SEASON_ROUTES.map((r) => r.split(' ')[0]).sort())
      for (const [method, path, body] of all(randomUUID())) {
        const res = await send(method, path, body)
        expect(res.status, `${method} ${path}`).toBe(404)
        expect(((await res.json()) as { error: { message: string } }).error.message).toBe(
          'No such API route',
        )
      }
      expect(await stored()).toEqual([{ time_zone: null, n: 0 }])

      await pool.query(
        `INSERT INTO feature_flag (key, scope, team_id, enabled) VALUES ('seasons', 'team', $1, true)`,
        [teamA],
      )
      let id = ''
      for (const i of [0, 1, 2, 3, 4]) {
        const [method, path, body, status] = all(id)[i]!
        const res = await send(method, path, body)
        expect(res.status, `${method} ${path}`).toBe(status)
        if (method === 'POST') id = seasonResponseSchema.parse(await res.json()).id
        if (method === 'GET') {
          const list = listSeasonsResponseSchema.parse(await res.json())
          expect(list.seasons.map((s) => s.id)).toEqual([id])
        }
        if (method === 'PATCH') {
          expect(seasonResponseSchema.parse(await res.json())).toMatchObject({ name: 'RCQ' })
        }
      }
      expect(await stored()).toEqual([{ time_zone: 'America/Vancouver', n: 0 }])
      // Bodies are validated: an edit can't change the format, and a delete needs a version.
      const patch = await send('PATCH', `${seasons}/${id}`, { ...edited, format: 'pioneer' })
      expect(patch.status).toBe(422)
      expect((await send('DELETE', `${seasons}/${id}`, {})).status).toBe(422)
    })

    it('platform and context filters reach all four reports, behind `matchDetails` (#638)', async () => {
      const get = async (path: string, query: string) =>
        (await send('GET', `/teams/${teamA}/${path}${query}`)).status
      const paths = [
        'reports/summary?',
        'reports/matchups?groupBy=deck&',
        'reports/players?',
        'matches?',
      ]
      for (const path of paths) {
        expect(await get(path, 'platform=paper'), path).toBe(404)
        expect(await get(path, 'context=not_set'), path).toBe(404)
        expect(await get(path, ''), path).toBe(200)
      }
      await pool.query(
        `INSERT INTO feature_flag (key, scope, team_id, enabled) VALUES ('matchDetails', 'team', $1, true)`,
        [teamA],
      )
      for (const path of paths) {
        expect(await get(path, 'platform=paper&context=not_set'), path).toBe(200)
        expect(await get(path, 'platform=mtgo'), path).toBe(422)
        expect(await get(path, 'context=casual'), path).toBe(422)
      }
      await pool.query(`DELETE FROM feature_flag WHERE key = 'matchDetails' AND team_id = $1`, [
        teamA,
      ])
    })

    it("POST /teams/:teamId/matches saves to the path team, not the user's other team", async () => {
      const archetypeId = randomUUID()
      const deckId = randomUUID()
      await pool.query(
        `INSERT INTO archetype (id, team_id, format, display_name, normalized_name, canonical_id)
         VALUES ($1, $2, 'pioneer', 'Rakdos', 'rakdos', $1)`,
        [archetypeId, teamB],
      )
      await pool.query(
        `INSERT INTO deck (id, team_id, owner_membership_id, name, format, archetype_id)
         SELECT $1, $2, id, 'Bravo deck', 'pioneer', $3 FROM membership
         WHERE team_id = $2 AND user_id = $4`,
        [deckId, teamB, archetypeId, userIds[0]],
      )
      const input = {
        deckId,
        opponent: { kind: 'unknown' },
        result: { mode: 'games', games: ['W', 'W'] },
        idempotencyKey: randomUUID(),
      }
      const created = await send('POST', `/teams/${teamB}/matches`, input)
      expect(created.status).toBe(201)
      const { id } = matchSchema.parse(await created.json())
      expect((await send('GET', `/teams/${teamB}/matches/${id}`)).status).toBe(200)
      expect((await send('GET', `/teams/${teamA}/matches/${id}`)).status).toBe(404)
      const { rows } = await pool.query('SELECT team_id FROM match WHERE id = $1', [id])
      expect(rows).toEqual([{ team_id: teamB }])
    })

    it('match details survive POST and GET; PATCH changes, clears, and keeps them (#681)', async () => {
      await pool.query(
        `INSERT INTO feature_flag (key, scope, team_id, enabled) VALUES ('matchDetails', 'team', $1, true)`,
        [teamA],
      )
      const make = async (path: string, body: object): Promise<unknown> => {
        const res = await send('POST', `/teams/${teamA}/${path}`, body)
        expect(res.status, path).toBe(201)
        return res.json()
      }
      const format = 'pioneer'
      const { archetype } = createArchetypeResponseSchema.parse(
        await make('archetypes', { format, displayName: 'Rakdos' }),
      )
      const deck = deckSchema.parse(
        await make('decks', {
          format,
          archetypeId: archetype.id,
          name: 'Alpha deck',
          idempotencyKey: randomUUID(),
        }),
      )
      const result = { opponent: { kind: 'unknown' }, result: { mode: 'match_only', outcome: 'W' } }
      const details = { platform: 'paper', playContext: 'tournament', playDraw: 'play' }
      const saved = matchSchema.parse(
        await make('matches', {
          ...result,
          ...details,
          deckId: deck.id,
          idempotencyKey: randomUUID(),
        }),
      )
      expect(saved).toMatchObject(details)
      const path = `/teams/${teamA}/matches/${saved.id}`
      const read = async () => matchResponseSchema.parse(await (await send('GET', path)).json())
      expect(await read()).toMatchObject(details)
      // Between them, the two edits send every detail, so a route that drops one fails.
      for (const [sent, stored] of [
        [
          { platform: 'magic_online', playContext: null },
          { platform: 'magic_online', playContext: null, playDraw: 'play' },
        ],
        [{ playDraw: 'draw' }, { platform: 'magic_online', playContext: null, playDraw: 'draw' }],
      ]) {
        const { version } = await read()
        const edited = await send('PATCH', path, { ...result, ...sent, version })
        expect(edited.status).toBe(200)
        expect(matchResponseSchema.parse(await edited.json())).toMatchObject(stored!)
        expect(await read()).toMatchObject(stored!)
      }
    })

    it('POST /teams: an invalid body is 422 and the team limit is 409; neither creates a team (#681)', async () => {
      const created = async () =>
        (await pool.query('SELECT 1 FROM team WHERE created_by_user_id = $1', [userIds[0]]))
          .rowCount
      const team = { name: 'Created', displayName: 'Me' }
      for (const bad of [{ ...team, name: ' ' }, { name: 'Created' }, { ...team, role: 'admin' }]) {
        expect(await errorOf(await send('POST', '/teams', bad))).toBe('422 validation_failed')
      }
      expect(await created()).toBe(0)
      for (let i = 0; i < CREATED_TEAMS_MAX; i++) {
        const res = await send('POST', '/teams', team)
        expect(res.status).toBe(201)
        createdTeams.push(createTeamResponseSchema.parse(await res.json()).teamId)
      }
      expect(await errorOf(await send('POST', '/teams', team))).toBe('409 team_limit_reached')
      expect(await created()).toBe(CREATED_TEAMS_MAX)
    })

    it('DELETE /me: the last admin of a team with other members gets last_admin and stays (#681)', async () => {
      await pool.query(`INSERT INTO membership (team_id, display_name) VALUES ($1, 'Other')`, [
        teamA,
      ])
      const res = await send('DELETE', `/teams/${teamA}/me`)
      expect(res.status).toBe(422)
      const { error } = errorBodySchema.parse(await res.json())
      expect(error.code).toBe('validation_failed')
      expect(error.fieldErrors?.body?.map((e) => e.code)).toEqual([LAST_ADMIN])
      const boot = await send('GET', `/teams/${teamA}/bootstrap`)
      expect(boot.status).toBe(200)
      expect(bootstrapResponseSchema.parse(await boot.json()).viewer.role).toBe('admin')
    })
  })

  it('refreshing a nested SPA route returns the app shell', async () => {
    const res = await fetch(`${base}/matches/abc`, { headers: { accept: 'text/html' } })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toMatch(/^text\/html/)
    expect(await res.text()).toContain('<div id="app">')
  })
})

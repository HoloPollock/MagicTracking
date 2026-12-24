import { randomBytes, randomUUID } from 'node:crypto'
import { globSync, readFileSync } from 'node:fs'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { H3, type HTTPError, type HTTPEvent } from 'nitro/h3'
import pg from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import purgeRoute from '../../server/api/v1/cron/purge-expired.get'
import { createAuth } from '../../server/auth/auth'
import { readDatabaseHealth } from '../../server/db/health'
import errorHandler from '../../server/utils/error-handler'
import requestIdMiddleware, { SLOW_REQUEST_MS } from '../../server/utils/request-id-middleware'
import { runCli } from '../unit/server/cli/run-cli'
import { captureOutput } from './capture-output'
import { databaseUrl } from './db/test-database'

/*
 * The redaction test (#500, #91): no server log line and no operator CLI output holds personal
 * data. Every `serverLog` call under `server/` is driven into its log branch here, on this file's
 * own database, with the synthetic values below in the rows, the requests, and the errors. The
 * last test fails if a call has no case here that reaches it.
 */

const LOG_MODULE = 'server/utils/log.ts'
// `file:line` of every call that ran, recorded on the way into the real function.
const reached = vi.hoisted(() => new Set<string>())
vi.mock(import('../../server/utils/log'), async (importActual) => {
  const { serverLog } = await importActual()
  return {
    serverLog: (...args) => {
      const caller = new Error().stack?.split('\n')[2] ?? ''
      reached.add(/server\/[^?]+?\.ts:\d+/.exec(caller)?.[0] ?? caller)
      serverLog(...args)
    },
  }
})

const SEEDED = {
  email: 'canary.okonkwo@mail-canary.example',
  displayName: 'Canary Okonkwo-Rivera',
  note: 'NOTE-CANARY mulliganed to four',
  inviteToken: 'inv-CANARY-q8Zr2LwX0fT5',
  sessionCookie: 'sess-CANARY-9mK4vB7nPp1c',
  bearerSecret: 'cron-CANARY-Jd83hQ6sYt2e',
  accountId: '104857600012345678901',
}
const everySeeded = Object.values(SEEDED).join(' | ')

const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 })
const db = drizzle(pool)
const userId = `redaction-${randomUUID()}`
const ids = { archetype: randomUUID(), deck: randomUUID() }
// Set by the first-admin CLI's success run, which must come before any other membership exists.
let teamId = ''
let membershipId = ''

beforeAll(async () => {
  // The routes and the CLIs import server/db/client, which reads this.
  vi.stubEnv('DATABASE_URL', databaseUrl)
  vi.stubEnv('CRON_SECRET', SEEDED.bearerSecret)
  await db.execute(
    sql`INSERT INTO "user" (id, name, email) VALUES (${userId}, ${SEEDED.displayName}, ${SEEDED.email})`,
  )
  await db.execute(sql`INSERT INTO account (id, account_id, provider_id, user_id)
    VALUES (${randomUUID()}, ${SEEDED.accountId}, 'google', ${userId})`)
  // Expired, so the purge deletes it.
  await db.execute(sql`INSERT INTO session (id, expires_at, token, user_id)
    VALUES (${randomUUID()}, now() - interval '1 day', ${SEEDED.sessionCookie}, ${userId})`)
  // What a refused write looks like: the row and every seeded value, in the message and the detail.
  await db.execute(
    sql.raw(`CREATE FUNCTION refuse_row() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'refused row % (${everySeeded})', to_jsonb(COALESCE(NEW, OLD))
          USING DETAIL = 'Failing row contains (${everySeeded}).';
      END $$`),
  )
})

afterAll(async () => {
  await endAppPool()
  await pool.end()
  vi.unstubAllEnvs()
})

/** Every write to `table` fails with a database error that carries the row, while `run` runs. */
async function refusingWrites<T>(table: string, run: () => T | Promise<T>) {
  await db.execute(
    sql.raw(`CREATE TRIGGER refuse_row BEFORE INSERT OR UPDATE OR DELETE ON ${table}
      FOR EACH ROW EXECUTE FUNCTION refuse_row()`),
  )
  try {
    return await run()
  } finally {
    await db.execute(sql.raw(`DROP TRIGGER refuse_row ON ${table}`))
  }
}

// Everything written during a test (capture-output.ts).
let output: string[] = []
const capture = () => captureOutput(output)
beforeEach(() => {
  output = []
  capture()
})
// The one assertion every case shares: nothing seeded was written anywhere.
afterEach(() => {
  vi.restoreAllMocks()
  const all = output.join('\n')
  for (const [name, value] of Object.entries(SEEDED)) {
    expect(all, `the seeded ${name} was logged`).not.toContain(value)
  }
})

const endAppPool = async () => (await import('../../server/db/client')).pool.end()

/** Runs a CLI, keeps what it printed, and puts the capture back (runCli restores the console). */
async function cli(entry: () => Promise<unknown>, args: string[]) {
  // runCli resets the module registry, and the CLI ends the pool of the client it imports. So end
  // the routes' client first, and reset again after, so the next import connects afresh.
  await endAppPool()
  const result = await runCli(entry, args)
  vi.resetModules()
  output.push(result.output)
  capture()
  return result
}

// The API pipeline as vite.config.ts wires it for Nitro, with the real purge route and two routes
// that only fail or wait. Each request carries the seeded cookie, bearer secret, token, and note.
const app = new H3({
  onError: (error: HTTPError, event: HTTPEvent) =>
    errorHandler(error, event, { defaultHandler: () => ({}) }),
})
  .use(requestIdMiddleware)
  .get('/api/v1/cron/purge-expired', purgeRoute)
  // A real query error: Drizzle's message holds the parameters, pg's holds the rejected value.
  .post('/api/v1/fails', async () => {
    const client = await import('../../server/db/client')
    return client.db.execute(sql`SELECT ${everySeeded}::int`)
  })
  .post('/api/v1/slow', async () => {
    await new Promise((resolve) => setTimeout(resolve, SLOW_REQUEST_MS + 50))
    return { ok: true }
  })

const send = (method: string, path: string) =>
  app.fetch(
    new Request(`http://localhost${path}?token=${SEEDED.inviteToken}&email=${SEEDED.email}`, {
      method,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${SEEDED.bearerSecret}`,
        cookie: `better-auth.session_token=${SEEDED.sessionCookie}`,
      },
      ...(method !== 'GET' && { body: JSON.stringify(SEEDED) }),
    }),
  )

const logged = () => output.join('\n')

// In file order: the first-admin CLI only runs while no membership exists, and its success run
// creates the team and member the later cases use.
describe('first-admin CLI', () => {
  const entry = () => import('../../server/cli/first-admin.run')
  const args = ['google', SEEDED.accountId, SEEDED.displayName, 'Canary Team']

  it('usage', async () => {
    const { code, output } = await cli(entry, ['github', ...args.slice(1)])
    expect([code, output.slice(0, 7)]).toEqual([2, 'Usage: '])
  })

  it('refusal', async () => {
    const { code, output } = await cli(entry, ['discord', ...args.slice(1)])
    expect([code, output]).toEqual([
      1,
      'No discord sign-in found for that account id. Sign in once first.',
    ])
  })

  it('unexpected error', async () => {
    await refusingWrites('team', async () => {
      const { code, output } = await cli(entry, args)
      expect([code, output]).toEqual([1, 'Bootstrap failed; nothing was changed.'])
    })
  })

  it('success', async () => {
    const { code, output } = await cli(entry, args)
    expect(code).toBe(0)
    const created = /^Created team (\S+) with admin membership (\S+)\.$/.exec(output)
    ;[teamId, membershipId] = [created?.[1] ?? '', created?.[2] ?? '']
    expect(membershipId).not.toBe('')

    // The rest of the member's data: a match with a note, and an invite old enough to purge.
    await db.execute(sql`INSERT INTO archetype
      (id, team_id, format, display_name, normalized_name, canonical_id)
      VALUES (${ids.archetype}, ${teamId}, 'modern', 'Burn', 'burn', ${ids.archetype})`)
    await db.execute(sql`INSERT INTO deck (id, team_id, owner_membership_id, name, format, archetype_id)
      VALUES (${ids.deck}, ${teamId}, ${membershipId}, 'Boros Burn', 'modern', ${ids.archetype})`)
    await db.execute(sql`INSERT INTO match (team_id, reporter_membership_id, deck_id, format,
        own_archetype_id, opponent_status, entry_mode, outcome, note)
      VALUES (${teamId}, ${membershipId}, ${ids.deck}, 'modern', ${ids.archetype},
        'unknown', 'match_only', 'W', ${SEEDED.note})`)
    await db.execute(sql`INSERT INTO invite (team_id, creator_membership_id, token_hash, expires_at)
      VALUES (${teamId}, ${membershipId}, ${SEEDED.inviteToken}, now() - interval '31 days')`)
  })
})

describe('API request log', () => {
  it('a failed request (5xx)', async () => {
    const res = await send('POST', '/api/v1/fails')
    expect(res.status).toBe(500)
    expect(logged()).toContain('"msg":"api request failed"')
    expect(logged()).toContain('"dbCode":"22P02"')
  })

  it('a slow request', async () => {
    const res = await send('POST', '/api/v1/slow')
    expect(res.status).toBe(200)
    expect(logged()).toContain('"msg":"api request slow"')
  })
})

describe('purge cron', () => {
  it('logs counts only', async () => {
    const res = await send('GET', '/api/v1/cron/purge-expired')
    expect(await res.json()).toMatchObject({ sessions: 1, invites: 1 })
    expect(logged()).toContain('"msg":"purge expired"')
  })

  it('a failed purge', async () => {
    await db.execute(sql`INSERT INTO session (id, expires_at, token, user_id)
      VALUES (${randomUUID()}, now() - interval '1 day', ${SEEDED.sessionCookie}, ${userId})`)
    await refusingWrites('session', async () => {
      expect((await send('GET', '/api/v1/cron/purge-expired')).status).toBe(500)
    })
    expect(logged()).toContain('"dbCode":"P0001"')
    expect(logged()).not.toContain('purge expired')
  })
})

describe('/health/db failure', () => {
  it('logs the category only', async () => {
    // Nothing listens on port 1; the URL holds a seeded secret as its password.
    const unreachable = new pg.Pool({
      connectionString: `postgres://health:${SEEDED.bearerSecret}@127.0.0.1:1/health`,
      max: 1,
    })
    await expect(readDatabaseHealth(drizzle(unreachable))).rejects.toMatchObject({
      code: 'unavailable',
    })
    await unreachable.end()
    expect(logged()).toBe('[health/db] unavailable reason=connect')
  })
})

describe('Better Auth', () => {
  const env = {
    BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
    BETTER_AUTH_URL: 'http://localhost:3000',
    AUTH_EMAIL_HMAC_KEY: randomBytes(32).toString('hex'),
    GOOGLE_CLIENT_ID: 'test-google',
    GOOGLE_CLIENT_SECRET: 'test-google-secret',
  }
  // The real configuration; only Google's ID-token check is stubbed.
  const auth = createAuth(db, env, { google: { verifyIdToken: async () => true } })
  /** An unsigned JWT: Google's getUserInfo only decodes it. */
  const idToken = [
    { alg: 'none' },
    {
      sub: `new-${SEEDED.accountId}`,
      email: SEEDED.email,
      email_verified: true,
      name: SEEDED.displayName,
    },
    'sig',
  ]
    .map((p) => Buffer.from(typeof p === 'string' ? p : JSON.stringify(p)).toString('base64url'))
    .join('.')
  const signInRequest = (body: object) =>
    new Request('http://localhost:3000/api/auth/sign-in/social', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost:3000',
        cookie: `better-auth.session_token=${SEEDED.sessionCookie}`,
      },
      body: JSON.stringify({ provider: 'google', ...body }),
    })
  const withIdToken = { idToken: { token: idToken, accessToken: SEEDED.bearerSecret } }

  it('its logger: a message with extra arguments', () => {
    const log = auth.options.logger?.log as (level: string, m: string, ...args: unknown[]) => void
    const error = new Error(`Failed query … params: ${everySeeded}`)
    log('error', 'Unable to create OAuth user', error, SEEDED, { tokens: SEEDED })
    expect(logged()).toBe('[auth] Unable to create OAuth user')
  })

  it('a sign-in whose user row the database refuses (an error Better Auth catches)', async () => {
    await refusingWrites('"user"', async () => {
      const res = await auth.handler(signInRequest(withIdToken))
      expect(res.status).toBe(401)
    })
    expect(logged()).toBe('[auth] Unable to create OAuth user')
  })

  // Better Auth doesn't catch these. Its router would print the whole error, with the query's
  // parameters (the new session token, the OAuth state, the callback path), so it must rethrow.
  it('a sign-in whose session row the database refuses (an error it does not catch)', async () => {
    await refusingWrites('session', async () => {
      await expect(auth.handler(signInRequest(withIdToken))).rejects.toThrow('Failed query')
    })
    expect(logged()).toBe('')
  })

  it('the real route: a sign-in redirect whose state row the database refuses', async () => {
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
    const { default: authRoute } = await import('../../server/api/auth/[...]')
    const res = await refusingWrites('verification', () =>
      new H3({
        onError: (error: HTTPError, event: HTTPEvent) =>
          errorHandler(error, event, { defaultHandler: () => ({}) }),
      })
        .use(requestIdMiddleware)
        .all('/api/auth/**', authRoute)
        // The login page passes the path to return to as the callback; here it holds a token.
        .fetch(signInRequest({ callbackURL: `/join/${SEEDED.inviteToken}` })),
    )
    expect(res.status).toBe(500)
    expect(logged()).toContain('"errorName":"DrizzleQueryError"')
    expect(logged()).toContain('"dbCode":"P0001"')
    expect(logged().split('\n')).toHaveLength(1)
  })
})

describe('erase-member CLI', () => {
  const entry = () => import('../../server/cli/erase-member.run')

  it('usage', async () => {
    const { code, output } = await cli(entry, [SEEDED.accountId, SEEDED.displayName])
    expect([code, output.slice(0, 7)]).toEqual([2, 'Usage: '])
  })

  it('refusal', async () => {
    expect(await cli(entry, [SEEDED.email])).toEqual({
      code: 1,
      output: 'That is not a membership id.',
    })
  })

  it('unexpected error', async () => {
    await refusingWrites('account', async () => {
      const { code, output } = await cli(entry, [membershipId])
      expect([code, output]).toEqual([1, 'Erasure failed; nothing was changed.'])
    })
  })

  it('success, then already erased', async () => {
    const erased = await cli(entry, [membershipId])
    expect([erased.code, erased.output.slice(0, 18)]).toEqual([0, 'Erased the sign-in'])
    const again = await cli(entry, [membershipId])
    expect([again.code, again.output]).toEqual([
      0,
      `Membership ${membershipId} was already erased. Nothing changed.`,
    ])
  })
})

describe('set-flag CLI', () => {
  const entry = () => import('../../server/cli/set-flag.run')

  it('usage', async () => {
    const { code, output } = await cli(entry, ['example', SEEDED.displayName])
    expect([code, output.slice(0, 7)]).toEqual([2, 'Usage: '])
  })

  it('refusal', async () => {
    expect(await cli(entry, ['example', 'on', '--team', SEEDED.accountId])).toEqual({
      code: 1,
      output: 'That is not a team id.',
    })
  })

  it('unexpected error', async () => {
    await refusingWrites('feature_flag', async () => {
      const { code, output } = await cli(entry, ['example', 'on', '--team', teamId])
      expect([code, output]).toEqual([1, 'Setting the flag failed; nothing was changed.'])
    })
  })

  it('success, then prune', async () => {
    expect(await cli(entry, ['example', 'on', '--team', teamId])).toEqual({
      code: 0,
      output: `Flag example is now on for team ${teamId}.`,
    })
    expect(await cli(entry, ['--prune'])).toEqual({
      code: 0,
      output: 'Deleted 0 row(s) for undeclared flags.',
    })
  })
})

it('every log call in server/ was reached by a case above', () => {
  const calls = globSync('server/**/*.ts')
    .filter((file) => file !== LOG_MODULE)
    .flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line, i) =>
          /\bserverLog\b|\bconsole\b/.test(line) && !line.startsWith('import { serverLog } from ')
            ? [`${file}:${i + 1}`]
            : [],
        ),
    )
  expect(calls).not.toEqual([])
  expect([...reached].sort()).toEqual(calls.sort())
})

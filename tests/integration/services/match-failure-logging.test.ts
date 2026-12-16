import { randomUUID } from 'node:crypto'
import { inspect } from 'node:util'
import { sql } from 'drizzle-orm'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { H3, type HTTPError, type HTTPEvent } from 'nitro/h3'
import pg from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import createMatchRoute from '../../../server/api/v1/teams/[teamId]/matches.post'
import editMatchRoute from '../../../server/api/v1/teams/[teamId]/matches/[id].patch'
import errorHandler from '../../../server/utils/error-handler'
import requestIdMiddleware from '../../../server/utils/request-id-middleware'
import { dropDatabase } from '../db/drop-database'
import { databaseUrl } from '../db/test-database'

/*
 * #264 (#108 item 6): when the database refuses a match save or edit, nothing we write to the
 * console, stdout, or stderr holds the match note or a query parameter. The real routes, services,
 * and database run on their own fresh database, where a trigger raises a Postgres error whose
 * message and detail both carry the note and the deck id. Only the sign-in lookup is stubbed.
 */

const NOTE = 'NOTE-CANARY-7f3a'
const userId = `mt-logging-${randomUUID()}`
vi.mock('../../../server/auth', () => ({ getCurrentUser: async () => ({ id: userId }) }))

const name = `match_logging_${Math.random().toString(36).slice(2, 8)}`
const ids = {
  team: randomUUID(),
  member: randomUUID(),
  archetype: randomUUID(),
  deck: randomUUID(),
}
const matchId = randomUUID()
let pool: pg.Pool
let fresh: NodePgDatabase
let setupDb: NodePgDatabase
let setupPool: pg.Pool

beforeAll(async () => {
  setupPool = new pg.Pool({ connectionString: databaseUrl, max: 1 })
  setupDb = drizzle(setupPool)
  await setupDb.execute(sql.raw(`CREATE DATABASE ${name}`))
  const url = new URL(databaseUrl)
  url.pathname = `/${name}`
  // The routes import server/db/client lazily, which reads this.
  vi.stubEnv('DATABASE_URL', url.toString())
  pool = new pg.Pool({ connectionString: url.toString(), max: 2 })
  fresh = drizzle(pool)
  await migrate(fresh, { migrationsFolder: 'db/migrations' })
  await fresh.execute(sql`
    INSERT INTO "user" (id, name, email) VALUES (${userId}, 'Player', ${`${userId}@users.invalid`});
  `)
  await fresh.execute(sql`INSERT INTO team (id, name) VALUES (${ids.team}, 'Logging')`)
  await fresh.execute(sql`INSERT INTO membership (id, team_id, user_id, display_name)
    VALUES (${ids.member}, ${ids.team}, ${userId}, 'Logger')`)
  await fresh.execute(sql`INSERT INTO archetype
    (id, team_id, format, display_name, normalized_name, canonical_id)
    VALUES (${ids.archetype}, ${ids.team}, 'modern', 'Burn', 'burn', ${ids.archetype})`)
  await fresh.execute(sql`INSERT INTO deck (id, team_id, owner_membership_id, name, format, archetype_id)
    VALUES (${ids.deck}, ${ids.team}, ${ids.member}, 'Boros Burn', 'modern', ${ids.archetype})`)
  await fresh.execute(sql`INSERT INTO match (id, team_id, reporter_membership_id, deck_id, format,
      own_archetype_id, opponent_status, entry_mode, outcome)
    VALUES (${matchId}, ${ids.team}, ${ids.member}, ${ids.deck}, 'modern', ${ids.archetype},
      'unknown', 'match_only', 'W')`)
  // What a failed write looks like: the note and a parameter in both the message and the detail.
  await fresh.execute(
    sql.raw(`CREATE FUNCTION refuse_canary() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.note LIKE '%NOTE-CANARY%' THEN
          RAISE EXCEPTION 'cannot store note % for deck %', NEW.note, NEW.deck_id
            USING DETAIL = 'Failing row contains (' || NEW.note || ', ' || NEW.deck_id || ').';
        END IF;
        RETURN NEW;
      END $$;
    CREATE TRIGGER refuse_canary BEFORE INSERT OR UPDATE ON match
      FOR EACH ROW EXECUTE FUNCTION refuse_canary();`),
  )
})

afterAll(async () => {
  const { pool: appPool } = await import('../../../server/db/client')
  await appPool.end()
  await pool.end()
  vi.unstubAllEnvs()
  await dropDatabase(setupDb, name)
  await setupPool.end()
})

// The API pipeline as vite.config.ts wires it for Nitro: the request-ID middleware, the routes,
// and our error handler. Same-origin middleware is left out: it only refuses cross-site writes.
const app = new H3({
  onError: (error: HTTPError, event: HTTPEvent) =>
    errorHandler(error, event, { defaultHandler: () => ({}) }),
})
  .use(requestIdMiddleware)
  .post('/api/v1/teams/:teamId/matches', createMatchRoute)
  .patch('/api/v1/teams/:teamId/matches/:id', editMatchRoute)

// Everything written during a request: every console level, and raw stdout and stderr. Each
// non-string argument is inspected in full, so a logged object or error can't hide what it holds.
let output: string[] = []
beforeEach(() => {
  output = []
  const record = (...args: unknown[]) =>
    output.push(args.map((a) => (typeof a === 'string' ? a : inspect(a, { depth: 10 }))).join(' '))
  for (const level of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) {
    vi.spyOn(console, level).mockImplementation(record)
  }
  for (const stream of [process.stdout, process.stderr]) {
    vi.spyOn(stream, 'write').mockImplementation((chunk: unknown) => {
      record(chunk instanceof Uint8Array ? Buffer.from(chunk).toString() : chunk)
      return true
    })
  }
})
afterEach(() => vi.restoreAllMocks())

const send = (method: string, path: string, body: unknown) =>
  app.fetch(
    new Request(`http://localhost${path}`, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )

async function expectRedactedFailure(res: Response, idempotencyKey?: string) {
  expect(res.status).toBe(500)
  const requestId = res.headers.get('x-request-id')
  expect(requestId).toBeTruthy()
  expect(await res.json()).toEqual({
    error: { code: 'internal', message: expect.any(String), requestId },
  })
  const all = output.join('\n')
  // The failure was really the database's, and it was logged: once, by ID and SQLSTATE only.
  expect(all).toContain(`"requestId":"${requestId}"`)
  expect(all.match(/"dbCode":"P0001"/g)).toHaveLength(1)
  expect(all).not.toContain(NOTE)
  // The query's other parameters: the deck, the signed-in user, and the retry key.
  expect(all).not.toContain(ids.deck)
  expect(all).not.toContain(userId)
  if (idempotencyKey) expect(all).not.toContain(idempotencyKey)
}

describe('a failed match save logs no note or query parameter (#264)', () => {
  it('POST /matches', async () => {
    const idempotencyKey = randomUUID()
    const res = await send('POST', `/api/v1/teams/${ids.team}/matches`, {
      deckId: ids.deck,
      opponent: { kind: 'unknown' },
      result: { mode: 'games', games: ['W', 'W'] },
      note: `close game ${NOTE}`,
      idempotencyKey,
    })
    await expectRedactedFailure(res, idempotencyKey)
  })

  it('PATCH /matches/:id', async () => {
    const res = await send('PATCH', `/api/v1/teams/${ids.team}/matches/${matchId}`, {
      opponent: { kind: 'unknown' },
      result: { mode: 'match_only', outcome: 'L' },
      note: `edited ${NOTE}`,
      version: 1,
    })
    await expectRedactedFailure(res)
  })
})

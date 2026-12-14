import { createServer, type Server, type Socket } from 'node:net'
import { APIError } from 'better-auth/api'
import { H3, type HTTPEvent, type HTTPError } from 'nitro/h3'
import pg from 'pg'
import { DrizzleQueryError } from 'drizzle-orm/errors'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import errorHandler from '../../../../server/utils/error-handler'
import { AppError } from '../../../../server/utils/errors'
import middleware, { SLOW_REQUEST_MS } from '../../../../server/utils/request-id-middleware'

// The API pipeline as Nitro wires it: the request-ID middleware, routes, and our error handler.
function app() {
  return (
    new H3({
      onError: (error: HTTPError, event: HTTPEvent) =>
        errorHandler(error, event, { defaultHandler: () => ({}) }),
    })
      .use(middleware)
      .post('/api/v1/boom', async (event) => {
        // What Drizzle throws: its message holds the query's parameters.
        const { notes } = (await event.req.json()) as { notes: string }
        const pgError = Object.assign(new Error('value too long for type character varying'), {
          code: '22001',
        })
        throw new DrizzleQueryError('insert into "match" ("notes") values ($1)', [notes], pgError)
      })
      .get('/api/v1/slow', () => {
        clock += SLOW_REQUEST_MS
        return { ok: true }
      })
      .get('/api/v1/invalid', () => {
        throw new AppError('validation_failed', 'Check the highlighted fields.')
      })
      .get('/api/v1/ok', () => ({ ok: true }))
      // Like Better Auth's session lookup when the database can't be reached (#412).
      .get('/api/v1/db-down', async (event) => {
        const port = event.url.searchParams.has('refused') ? closedPort : silentPort
        const busy = event.url.searchParams.has('busy')
        const pool = new pg.Pool({
          connectionString: `postgres://u:pw-secret@127.0.0.1:${port}/db`,
          connectionTimeoutMillis: 50,
          max: 1,
        })
        // `busy`: the pool's only connection is taken, so this query waits in the pool's queue.
        const first = busy ? pool.query('select 1').catch(() => undefined) : undefined
        try {
          await pool.query('select 1')
        } catch (cause) {
          throw APIError.from(
            'INTERNAL_SERVER_ERROR',
            { code: 'FAILED_TO_GET_SESSION', message: 'Failed to get session' },
            { cause },
          )
        } finally {
          await first
          await pool.end()
        }
      })
      .get('/api/v1/unavailable', () => {
        throw new AppError('unavailable', 'db down')
      })
      .get('/api/v1/returned-error', () => new Error('db down'))
      .get('/api/v1/response-502', () => new Response('bad gateway', { status: 502 }))
      .get('/api/v1/status-503', (event) => {
        event.res.status = 503
        return { error: 'auth library failure' }
      })
      // Like server/api/[...].ts, which answers every unknown API path.
      .all('/api/**', () => {
        throw new AppError('not_found', 'No such API route')
      })
  )
}

// A server that accepts connections and never answers: a database that is still waking up.
let silent: Server
let silentPort = 0
// A port nobody listens on: the database host refuses the connection.
let closedPort = 0
const sockets: Socket[] = []
beforeAll(async () => {
  silent = createServer((socket) => sockets.push(socket))
  await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve))
  silentPort = (silent.address() as { port: number }).port
  const closed = createServer()
  await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve))
  closedPort = (closed.address() as { port: number }).port
  await new Promise((resolve) => closed.close(resolve))
})
afterAll(() => {
  for (const socket of sockets) socket.destroy()
  silent.close()
})

let clock = 0
// Every console line written during a test, whatever the level.
let logged: string[] = []

beforeEach(() => {
  clock = 0
  logged = []
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(
        args.map((a) => (a instanceof Error ? `${a.stack} ${a.cause}` : String(a))).join(' '),
      )
    })
  }
})
afterEach(() => vi.restoreAllMocks())

/** Our own entries: single-line JSON objects. */
const entries = () =>
  logged.filter((l) => l.startsWith('{')).map((l) => JSON.parse(l) as Record<string, unknown>)

describe('request logging (#244)', () => {
  it('logs a 500 once with its request ID and nothing the client sent', async () => {
    const secrets = {
      cookie: 'better-auth.session_token=cookie-secret-123',
      token: 'invite-token-secret-456',
      notes: 'opponent misplayed on turn 3 notes-secret-789',
      email: 'player@example.test',
    }
    const res = await app().fetch(
      new Request('http://localhost/api/v1/boom?token=query-secret-000', {
        method: 'POST',
        headers: {
          cookie: secrets.cookie,
          authorization: 'Bearer auth-secret',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ token: secrets.token, notes: secrets.notes, email: secrets.email }),
      }),
    )
    expect(res.status).toBe(500)
    const requestId = res.headers.get('x-request-id')
    const failed = entries()
    expect(failed).toEqual([
      {
        msg: 'api request failed',
        requestId,
        method: 'POST',
        path: '/api/v1/boom',
        status: 500,
        durationMs: 0,
        errorName: 'DrizzleQueryError',
        errorCode: 'internal',
        dbCode: '22001',
        cause: 'DrizzleQueryError < Error:22001',
      },
    ])
    const all = logged.join('\n')
    for (const value of [...Object.values(secrets), 'auth-secret', 'query-secret-000']) {
      expect(all).not.toContain(value)
    }
    // Not even the raw database error, which h3 would print for an unhandled throw.
    expect(all).not.toContain('too long')
    expect(all).not.toContain('Failed query')
  })

  it('logs why a database connection failed, without its message (#412)', async () => {
    const res = await app().fetch(new Request('http://localhost/api/v1/db-down'))
    expect(res.status).toBe(500)
    expect(entries()).toEqual([
      expect.objectContaining({
        msg: 'api request failed',
        errorName: 'APIError',
        errorCode: 'internal',
        cause:
          'APIError:FAILED_TO_GET_SESSION < Error:CONNECT_TIMEOUT < Error:CONNECTION_TERMINATED',
      }),
    ])
    const all = logged.join('\n')
    for (const value of ['pw-secret', 'Connection terminated', 'Failed to get session']) {
      expect(all).not.toContain(value)
    }
  })

  it('logs the errno of a refused database connection (#412)', async () => {
    const res = await app().fetch(new Request('http://localhost/api/v1/db-down?refused'))
    expect(res.status).toBe(500)
    expect(entries()).toEqual([
      expect.objectContaining({ cause: 'APIError:FAILED_TO_GET_SESSION < Error:ECONNREFUSED' }),
    ])
  })

  it('logs a request that waited too long for a pooled connection (#412)', async () => {
    const res = await app().fetch(new Request('http://localhost/api/v1/db-down?busy'))
    expect(res.status).toBe(500)
    expect(entries()).toEqual([
      expect.objectContaining({ cause: 'APIError:FAILED_TO_GET_SESSION < Error:POOL_TIMEOUT' }),
    ])
    expect(logged.join('\n')).not.toContain('timeout exceeded')
  })

  it('never logs a message as a code, even one naming an inherited property (#412)', async () => {
    const h3 = new H3({
      onError: (error: HTTPError, event: HTTPEvent) =>
        errorHandler(error, event, { defaultHandler: () => ({}) }),
    })
      .use(middleware)
      .get('/api/v1/odd', () => {
        const cause = Object.assign(new Error('constructor'), { code: 'user@x.com failed' })
        throw APIError.from('INTERNAL_SERVER_ERROR', { code: 'BOOM', message: 'x' }, { cause })
      })
    const res = await h3.fetch(new Request('http://localhost/api/v1/odd'))
    expect(res.status).toBe(500)
    expect(entries()).toEqual([expect.objectContaining({ cause: 'APIError:BOOM < Error' })])
    expect(logged.join('\n')).not.toContain('user@x.com')
  })

  it('logs a slow request whatever its status', async () => {
    const res = await app().fetch(new Request('http://localhost/api/v1/slow'))
    expect(res.status).toBe(200)
    expect(entries()).toEqual([
      {
        msg: 'api request slow',
        requestId: res.headers.get('x-request-id'),
        method: 'GET',
        path: '/api/v1/slow',
        status: 200,
        durationMs: SLOW_REQUEST_MS,
      },
    ])
  })

  it.each([
    [
      '/api/v1/unavailable',
      503,
      { errorName: 'AppError', errorCode: 'unavailable', cause: 'AppError' },
    ],
    ['/api/v1/returned-error', 500, { errorName: 'Error', errorCode: 'internal', cause: 'Error' }],
    ['/api/v1/response-502', 502, {}],
    ['/api/v1/status-503', 503, {}],
  ])('logs every other kind of 5xx once: %s', async (path, status, error) => {
    const res = await app().fetch(new Request(`http://localhost${path}`))
    expect(res.status).toBe(status)
    expect(entries()).toEqual([
      {
        msg: 'api request failed',
        // h3 drops prepared headers from a returned Response >= 400, so that one has no header.
        requestId: res.headers.get('x-request-id') ?? expect.stringMatching(/^[\w-]{22}$/),
        method: 'GET',
        path,
        status,
        durationMs: 0,
        ...error,
      },
    ])
  })

  it.each([
    ['/api/v1/ok', 200],
    ['/api/v1/invalid', 422],
    ['/api/v1/missing', 404],
  ])('logs nothing for a fast %s (%i)', async (path, status) => {
    const res = await app().fetch(new Request(`http://localhost${path}`))
    expect(res.status).toBe(status)
    expect(logged).toEqual([])
  })
})

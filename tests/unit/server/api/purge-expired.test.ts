import { H3, type HTTPError, type HTTPEvent } from 'nitro/h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import purgeRoute from '../../../../server/api/v1/cron/purge-expired.get'
import errorHandler from '../../../../server/utils/error-handler'
import requestIdMiddleware from '../../../../server/utils/request-id-middleware'

// The route with its purge and database stubbed: the real purge is covered by purge.test.ts.
const counts = { idempotencyRecords: 3, sessions: 2, verifications: 1, invites: 0 }
const purgeExpired = vi.fn()
vi.mock('../../../../server/services/purge', () => ({
  purgeExpired: (...args: unknown[]) => purgeExpired(...args),
}))
vi.mock('../../../../server/db/client', () => ({ db: {} }))

const SECRET = 'test-cron-secret'
const app = new H3({
  onError: (error: HTTPError, event: HTTPEvent) =>
    errorHandler(error, event, { defaultHandler: () => ({}) }),
})
  .use(requestIdMiddleware)
  .get('/api/v1/cron/purge-expired', purgeRoute)

const call = (authorization?: string) =>
  app.fetch(
    new Request('http://localhost/api/v1/cron/purge-expired', {
      headers: authorization ? { authorization } : {},
    }),
  )

// Every console line, whatever the level.
let logged: string[] = []
beforeEach(() => {
  logged = []
  vi.stubEnv('CRON_SECRET', SECRET)
  purgeExpired.mockReset().mockResolvedValue(counts)
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '))
    })
  }
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

const purgeLines = () => logged.filter((line) => line.includes('purge expired'))

describe('GET /api/v1/cron/purge-expired log line (#297)', () => {
  it('writes one JSON line with the request ID and the four counts after a purge', async () => {
    const res = await call(`Bearer ${SECRET}`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(counts)
    expect(console.info).toHaveBeenCalledTimes(1)
    expect(logged).toHaveLength(1)
    expect(JSON.parse(logged[0]!)).toEqual({
      msg: 'purge expired',
      requestId: res.headers.get('x-request-id'),
      ...counts,
    })
    expect(logged[0]).not.toContain(SECRET)
  })

  it('writes no purge line when the secret is missing or wrong', async () => {
    for (const authorization of [undefined, 'Bearer wrong']) {
      const res = await call(authorization)
      expect(res.status).toBe(401)
    }
    expect(purgeExpired).not.toHaveBeenCalled()
    expect(console.info).not.toHaveBeenCalled()
    expect(purgeLines()).toEqual([])
  })

  it('writes no purge line when the purge fails', async () => {
    purgeExpired.mockRejectedValue(new Error('db down'))
    const res = await call(`Bearer ${SECRET}`)
    expect(res.status).toBe(500)
    expect(console.info).not.toHaveBeenCalled()
    expect(purgeLines()).toEqual([])
    // The request-ID middleware's failure line still covers it.
    expect(logged.some((line) => line.includes('api request failed'))).toBe(true)
  })
})

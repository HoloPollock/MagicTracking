import { H3Event, HTTPError } from 'nitro/h3'
import { describe, expect, it } from 'vitest'
import middleware from '../../../../server/utils/request-id-middleware'
import { AppError } from '../../../../server/utils/errors'

// Runs the middleware with a `next` that throws, the way a failing route handler does.
function run(thrown: unknown): Promise<unknown> {
  const event = new H3Event(new Request('http://localhost/api/v1/x'))
  return Promise.resolve(
    middleware(event, () => {
      throw thrown
    }),
  )
}

describe('request-ID middleware', () => {
  it('rethrows an expected AppError as a handled HTTPError with its status (#152)', async () => {
    const appError = new AppError('unauthenticated', 'Sign in to continue.')
    const error = (await run(appError).catch((e: unknown) => e)) as HTTPError
    expect(HTTPError.isError(error)).toBe(true)
    expect(error.status).toBe(401)
    expect(error.unhandled).toBeFalsy()
    // The error handler reads the AppError from `cause`.
    expect(error.cause).toBe(appError)
  })

  it.each([
    new AppError('internal', 'boom'),
    new AppError('unavailable', 'db down'),
    new Error('db down'),
  ])('leaves real failures unwrapped, so h3 still logs them: %s', async (thrown) => {
    await expect(run(thrown)).rejects.toBe(thrown)
  })

  it('sets the request ID header and passes a normal response through', async () => {
    const event = new H3Event(new Request('http://localhost/api/v1/x'))
    expect(await middleware(event, () => 'ok')).toBe('ok')
    expect(event.res.headers.get('x-request-id')).toBe(event.context.requestId)
  })
})

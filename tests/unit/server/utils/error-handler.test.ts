import { HTTPError, H3Event, type HTTPEvent } from 'nitro/h3'
import { describe, expect, it } from 'vitest'
import errorHandler from '../../../../server/utils/error-handler'
import { AppError, INTERNAL_ERROR_MESSAGE } from '../../../../server/utils/errors'

// Calls the handler the way Nitro does; our handler never falls back to Nitro's default.
async function handle(error: HTTPError, event: HTTPEvent): Promise<Response> {
  return (await errorHandler(error, event, { defaultHandler: () => ({}) })) as Response
}

function eventWithRequestId(requestId: string): H3Event {
  const event = new H3Event(new Request('http://localhost/api/v1/x'))
  event.context.requestId = requestId
  return event
}

describe('Nitro error handler', () => {
  it('turns an unhandled error into a generic 500 with the request ID, leaking nothing', async () => {
    const thrown = new Error('duplicate key value violates unique constraint "x"')
    const res = await handle(new HTTPError(thrown), eventWithRequestId('rid-1'))
    expect(res.status).toBe(500)
    expect(res.headers.get('x-request-id')).toBe('rid-1')
    // Error responses are never cacheable, whatever the route rules said.
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const text = await res.text()
    expect(JSON.parse(text)).toEqual({
      error: { code: 'internal', message: INTERNAL_ERROR_MESSAGE, requestId: 'rid-1' },
    })
    expect(text).not.toContain('duplicate key')
  })

  it('keeps the code and status of an AppError thrown by a handler', async () => {
    const res = await handle(
      new HTTPError(new AppError('not_found', 'No such API route')),
      eventWithRequestId('rid-2'),
    )
    expect(res.status).toBe(404)
    expect(await res.json()).toMatchObject({ error: { code: 'not_found', requestId: 'rid-2' } })
  })

  it('keeps a real failure a 500 even when it carries status 400 (#655)', async () => {
    const thrown = Object.assign(new Error('secret detail'), { status: 400 })
    const res = await handle(new HTTPError(thrown), new H3Event(new Request('http://localhost/x')))
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('secret detail')
  })

  it('reads a bare 400 as a bad path only before the middleware ran (#655)', async () => {
    const bare = new HTTPError({ status: 400 })
    const before = await handle(bare, new H3Event(new Request('http://localhost/x')))
    expect(before.status).toBe(404)
    // After it, the request log already says 500; the answer must match.
    expect((await handle(bare, eventWithRequestId('rid-4'))).status).toBe(500)
  })

  it('creates a request ID when the middleware did not run', async () => {
    const res = await handle(
      new HTTPError({ status: 404 }),
      new H3Event(new Request('http://localhost/x')),
    )
    const id = res.headers.get('x-request-id')
    expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(await res.json()).toMatchObject({ error: { code: 'internal', requestId: id } })
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { ApiError, apiRequest } from '../../../src/lib/api'

const deckSchema = z.object({ id: z.string(), name: z.string() })

function stubFetch(impl: (url: string, init: RequestInit) => Promise<Response>) {
  const fn = vi.fn(impl)
  vi.stubGlobal('fetch', fn)
  return fn
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

async function caught(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (e) {
    return e
  }
  throw new Error('expected a rejection')
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('apiRequest', () => {
  it('sends same-origin JSON and returns the parsed body', async () => {
    const fetch = stubFetch(async () => json(200, { id: 'd1', name: 'Mono Red' }))
    const deck = await apiRequest('/decks/d1', {
      method: 'PATCH',
      body: { name: 'Mono Red' },
      schema: deckSchema,
    })

    expect(deck).toEqual({ id: 'd1', name: 'Mono Red' })
    const [url, init] = fetch.mock.calls[0]!
    expect(url).toBe('/api/v1/decks/d1')
    expect(init).toMatchObject({
      method: 'PATCH',
      credentials: 'same-origin',
      body: '{"name":"Mono Red"}',
    })
    expect(init.headers).toMatchObject({
      'Content-Type': 'application/json',
      Accept: 'application/json',
    })
  })

  it('throws ApiError with field errors for a 422', async () => {
    stubFetch(async () =>
      json(422, {
        error: {
          code: 'validation_failed',
          message: 'Check the highlighted fields.',
          requestId: 'req-1',
          fieldErrors: { opponent: [{ code: 'required', message: 'Choose an opponent.' }] },
        },
      }),
    )
    const err = await caught(
      apiRequest('/matches', { method: 'POST', body: {}, schema: z.unknown() }),
    )

    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({
      status: 422,
      code: 'validation_failed',
      message: 'Check the highlighted fields.',
      requestId: 'req-1',
      fieldErrors: { opponent: [{ code: 'required', message: 'Choose an opponent.' }] },
    })
  })

  it('throws ApiError unauthenticated for a 401', async () => {
    stubFetch(async () =>
      json(401, {
        error: { code: 'unauthenticated', message: 'Sign in to continue.', requestId: 'req-2' },
      }),
    )
    const err = await caught(apiRequest('/bootstrap', { schema: z.unknown() }))

    expect(err).toMatchObject({ status: 401, code: 'unauthenticated', requestId: 'req-2' })
  })

  it('turns an HTML 404 into bad_response without leaking the HTML', async () => {
    stubFetch(async () => new Response('<!doctype html><h1>Not Found</h1>', { status: 404 }))
    const err = await caught(apiRequest('/nope', { schema: z.unknown() }))

    expect(err).toMatchObject({ status: 404, code: 'bad_response' })
    expect((err as ApiError).message).not.toContain('<')
  })

  it('treats a non-API 401 page as unauthenticated', async () => {
    stubFetch(async () => new Response('<h1>Unauthorized</h1>', { status: 401 }))
    const err = await caught(apiRequest('/bootstrap', { schema: z.unknown() }))

    expect(err).toMatchObject({ status: 401, code: 'unauthenticated' })
    expect((err as ApiError).message).not.toContain('<')
  })

  it('turns an error body with an unknown code into bad_response', async () => {
    stubFetch(async () => json(500, { error: { code: 'teapot', message: 'Short and stout.' } }))
    const err = await caught(apiRequest('/bootstrap', { schema: z.unknown() }))

    expect(err).toMatchObject({ status: 500, code: 'bad_response' })
  })

  it('turns a timeout into network_error', async () => {
    stubFetch(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal!.addEventListener('abort', () => reject(init.signal!.reason))
        }),
    )
    const err = await caught(apiRequest('/matches', { schema: z.unknown(), timeoutMs: 5 }))

    expect(err).toMatchObject({ status: 0, code: 'network_error' })
  })

  it('with a caller signal and a timeout, tells a timeout from a caller abort', async () => {
    stubFetch(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal!.addEventListener('abort', () => reject(init.signal!.reason))
        }),
    )
    const timedOut = await caught(
      apiRequest('/matches', {
        schema: z.unknown(),
        signal: new AbortController().signal,
        timeoutMs: 5,
      }),
    )
    expect(timedOut).toMatchObject({ status: 0, code: 'network_error' })

    const controller = new AbortController()
    const pending = caught(
      apiRequest('/matches', { schema: z.unknown(), signal: controller.signal, timeoutMs: 1000 }),
    )
    controller.abort()
    const aborted = await pending
    expect(aborted).not.toBeInstanceOf(ApiError)
    expect(aborted).toMatchObject({ name: 'AbortError' })
  })

  it('never returns data once the caller has aborted', async () => {
    const controller = new AbortController()
    stubFetch(async () => {
      const res = json(200, { id: 'd1', name: 'Mono Red' })
      const read = res.json.bind(res)
      vi.spyOn(res, 'json').mockImplementation(async () => {
        const body: unknown = await read()
        controller.abort()
        return body
      })
      return res
    })
    const err = await caught(
      apiRequest('/decks/d1', { schema: deckSchema, signal: controller.signal }),
    )

    expect(err).not.toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ name: 'AbortError' })
  })

  it('turns a network failure into network_error', async () => {
    stubFetch(async () => {
      throw new TypeError('Failed to fetch')
    })
    const err = await caught(apiRequest('/bootstrap', { schema: z.unknown() }))

    expect(err).toMatchObject({ status: 0, code: 'network_error' })
  })

  it('rejects an aborted request with an AbortError, not an ApiError', async () => {
    stubFetch(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal!.addEventListener('abort', () => reject(init.signal!.reason))
        }),
    )
    const controller = new AbortController()
    const pending = caught(
      apiRequest('/results', { schema: z.unknown(), signal: controller.signal }),
    )
    controller.abort()
    const err = await pending

    expect(err).not.toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ name: 'AbortError' })
  })

  it('rejects with an AbortError when aborted while reading the body', async () => {
    const controller = new AbortController()
    stubFetch(async () => {
      const res = json(200, {})
      vi.spyOn(res, 'json').mockImplementation(() => {
        controller.abort()
        return Promise.reject(controller.signal.reason)
      })
      return res
    })
    const err = await caught(
      apiRequest('/results', { schema: z.unknown(), signal: controller.signal }),
    )

    expect(err).not.toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ name: 'AbortError' })
  })

  it('throws bad_response when a successful body fails its schema', async () => {
    stubFetch(async () => json(200, { id: 42 }))
    const err = await caught(apiRequest('/decks/d1', { schema: deckSchema }))

    expect(err).toMatchObject({ status: 200, code: 'bad_response' })
  })

  it('writes nothing to browser storage', async () => {
    const setItem = vi.fn()
    vi.stubGlobal('localStorage', { setItem })
    vi.stubGlobal('sessionStorage', { setItem })
    stubFetch(async () => json(200, { id: 'd1', name: 'Mono Red' }))
    await apiRequest('/decks/d1', { schema: deckSchema })

    expect(setItem).not.toHaveBeenCalled()
  })
})

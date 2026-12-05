import { defineMiddleware, HTTPError, type H3Event } from 'nitro/h3'
import { toErrorResponse } from './errors'
import { createRequestId } from './request-id'

/** Requests at least this slow are logged whatever their status (#244). */
export const SLOW_REQUEST_MS = 1000

/**
 * Gives every API request an ID, echoed in the `x-request-id` header.
 * h3 prints any thrown non-`HTTPError` in full, and a database error's message holds the query's
 * parameters (match notes, emails). So every thrown error is rethrown as a handled `HTTPError` (the
 * original is the `cause`, which the error handler reads), and failed (5xx) and slow requests
 * write one JSON line with the ID instead (#152, #244).
 */
export default defineMiddleware(async (event, next) => {
  const requestId = createRequestId()
  event.context.requestId = requestId
  event.res.headers.set('x-request-id', requestId)
  const start = performance.now()
  let status = 200
  let failed = false
  let failure: unknown
  try {
    const result = await next()
    // h3 answers a returned error like a thrown one.
    if (result instanceof Error) [failed, failure] = [true, result]
    else status = result instanceof Response ? result.status : (event.res.status ?? 200)
    return result
  } catch (error) {
    ;[failed, failure] = [true, error]
    throw HTTPError.isError(error) ? error : new HTTPError(error as Error)
  } finally {
    logRequest(event, requestId, status, performance.now() - start, failed, failure)
  }
})

/**
 * Only IDs, the route, and timings: never bodies, headers, the query string, or error messages,
 * which can hold cookies, tokens, emails, or match notes (BACKEND_ARCHITECTURE §10).
 */
function logRequest(
  event: H3Event,
  requestId: string,
  status: number,
  durationMs: number,
  failed: boolean,
  failure: unknown,
) {
  let error: { errorName: string; errorCode: string; dbCode?: string } | undefined
  if (failed) {
    // The same unwrapping and status as the error handler, so the log matches the response.
    const cause = HTTPError.isError(failure) ? (failure.cause ?? failure) : failure
    const response = toErrorResponse(cause, requestId)
    status = response.status
    error = {
      // The class name: Drizzle's errors leave `name` as 'Error'. The bundle keeps class names.
      errorName: cause instanceof Error ? cause.constructor.name || cause.name : typeof cause,
      errorCode: response.body.error.code,
      ...sqlState(cause),
    }
  }
  if (status < 500 && durationMs < SLOW_REQUEST_MS) return
  const line = JSON.stringify({
    msg: status >= 500 ? 'api request failed' : 'api request slow',
    requestId,
    method: event.req.method,
    path: event.url.pathname,
    status,
    durationMs: Math.round(durationMs),
    ...error,
  })
  if (status >= 500) console.error(line)
  else console.warn(line)
}

/** The Postgres SQLSTATE (for example `23505`) of a database error or its cause, never its message. */
function sqlState(error: unknown): { dbCode?: string } {
  for (let e = error, depth = 0; e instanceof Error && depth < 3; e = e.cause, depth++) {
    const code = (e as { code?: unknown }).code
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return { dbCode: code }
  }
  return {}
}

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
  let error: { errorName: string; errorCode: string; dbCode?: string; cause: string } | undefined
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
      cause: describeCause(cause),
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
  // eslint-disable-next-line no-console -- in tests/integration/log-redaction.test.ts
  if (status >= 500) console.error(line)
  // eslint-disable-next-line no-console -- in tests/integration/log-redaction.test.ts
  else console.warn(line)
}

/** pg's connection failures carry no `code`; these fixed messages map to one (#412). */
const PG_FAILURES = new Map([
  ['timeout exceeded when trying to connect', 'POOL_TIMEOUT'],
  ['Connection terminated due to connection timeout', 'CONNECT_TIMEOUT'],
  ['Connection terminated unexpectedly', 'CONNECTION_TERMINATED'],
])

/**
 * Why a request failed, without personal data (#412): the class and code of the error and each
 * cause under it, for example `APIError:FAILED_TO_GET_SESSION < Error:CONNECT_TIMEOUT < Error:ETIMEDOUT`.
 * A code is an errno, a SQLSTATE, or a library's constant, never a message.
 */
function describeCause(error: unknown): string {
  const links: string[] = []
  for (let e = error, depth = 0; depth < 6; e = (e as Error).cause, depth++) {
    if (!(e instanceof Error)) {
      if (e !== undefined) links.push(typeof e)
      break
    }
    const raw = (e as { code?: unknown }).code ?? (e as { body?: { code?: unknown } }).body?.code
    const code =
      typeof raw === 'string' && /^[A-Z0-9_]{2,64}$/.test(raw) ? raw : PG_FAILURES.get(e.message)
    links.push(`${e.constructor.name || e.name}${code ? `:${code}` : ''}`)
  }
  return links.join(' < ')
}

/** The Postgres SQLSTATE (for example `23505`) of a database error or its cause, never its message. */
function sqlState(error: unknown): { dbCode?: string } {
  for (let e = error, depth = 0; e instanceof Error && depth < 3; e = e.cause, depth++) {
    const code = (e as { code?: unknown }).code
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return { dbCode: code }
  }
  return {}
}

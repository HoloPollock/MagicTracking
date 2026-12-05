import { defineMiddleware, HTTPError, type H3Event } from 'nitro/h3'
import { AppError, toErrorResponse } from './errors'
import { createRequestId } from './request-id'

/** Requests at least this slow are logged whatever their status (#244). */
export const SLOW_REQUEST_MS = 1000

/**
 * Gives every API request an ID, echoed in the `x-request-id` header.
 * h3 logs any thrown non-`HTTPError` as unhandled, so expected (4xx) AppErrors are rethrown as
 * handled `HTTPError`s (the AppError is the `cause`) and stay out of the error logs (#152).
 * Failed (5xx) and slow requests write one JSON line with the ID (#244).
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
    if (error instanceof AppError && error.status < 500) throw new HTTPError(error)
    throw error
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
  let error: { errorName: string; errorCode: string } | undefined
  if (failed) {
    // The same unwrapping and status as the error handler, so the log matches the response.
    const cause = HTTPError.isError(failure) ? (failure.cause ?? failure) : failure
    const response = toErrorResponse(cause, requestId)
    status = response.status
    error = {
      errorName: cause instanceof Error ? cause.name : typeof cause,
      errorCode: response.body.error.code,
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

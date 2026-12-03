import { defineErrorHandler } from 'nitro'
import { H3Event } from 'nitro/h3'
import { createRequestId } from './request-id'
import { toErrorResponse } from './errors'

/** Every thrown error becomes the public error body (#5); h3 wraps the original in `cause`. */
// shortcut: h3 logs any thrown non-HTTPError, so a thrown AppError (an expected 4xx) is also
// logged with its stack; revisit when the first handler throws AppErrors routinely.
export default defineErrorHandler((error, event) => {
  const fromMiddleware = event instanceof H3Event ? event.context.requestId : undefined
  const requestId = typeof fromMiddleware === 'string' ? fromMiddleware : createRequestId()
  const { status, body } = toErrorResponse(error.cause ?? error, requestId)
  // Route-rule headers are lost on a thrown error, so error bodies set their own (#117 QA).
  return Response.json(body, {
    status,
    headers: { 'x-request-id': requestId, 'cache-control': 'private, no-store' },
  })
})

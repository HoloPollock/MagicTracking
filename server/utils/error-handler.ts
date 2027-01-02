import { defineErrorHandler } from 'nitro'
import { H3Event } from 'nitro/h3'
import { createRequestId } from './request-id'
import { AppError, toErrorResponse } from './errors'

/** Every thrown error becomes the public error body (#5); h3 wraps the original in `cause`. */
// Expected AppErrors reach here wrapped as handled HTTPErrors, so h3 logs only real failures (#152).
export default defineErrorHandler((error, event) => {
  const fromMiddleware = event instanceof H3Event ? event.context.requestId : undefined
  const requestId = typeof fromMiddleware === 'string' ? fromMiddleware : createRequestId()
  // h3's own 400, thrown before any middleware: a path it can't decode, such as `/%ff` (#655).
  const badPath =
    fromMiddleware === undefined && error.status === 400 && !(error.cause instanceof Error)
  const thrown = badPath ? new AppError('not_found', 'That address isn’t valid.') : error.cause
  const { status, body } = toErrorResponse(thrown ?? error, requestId)
  const headers = new Headers(event instanceof H3Event ? event.res.errHeaders : undefined)
  // Route-rule headers are lost on a thrown error, so error bodies set their own (#117 QA).
  headers.set('x-request-id', requestId)
  headers.set('cache-control', 'private, no-store')
  return Response.json(body, { status, headers })
})

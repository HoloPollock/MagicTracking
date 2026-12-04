import { defineMiddleware, HTTPError } from 'nitro/h3'
import { AppError } from './errors'
import { createRequestId } from './request-id'

/**
 * Gives every API request an ID, echoed in the `x-request-id` header.
 * h3 logs any thrown non-`HTTPError` as unhandled, so expected AppErrors are rethrown as
 * handled `HTTPError`s (the AppError is the `cause`) and stay out of the error logs (#152).
 */
export default defineMiddleware(async (event, next) => {
  const requestId = createRequestId()
  event.context.requestId = requestId
  event.res.headers.set('x-request-id', requestId)
  try {
    return await next()
  } catch (error) {
    if (error instanceof AppError && error.code !== 'internal') throw new HTTPError(error)
    throw error
  }
})

import { defineHandler } from 'nitro/h3'
import { AppError, toErrorResponse } from '../server/utils/errors'

// Unknown API paths must get a JSON 404, never the SPA's index.html. Returned rather than
// thrown, so h3 does not log every probe of a missing path as an unhandled error.
export default defineHandler((event) => {
  const notFound = new AppError('not_found', 'No such API route')
  const { status, body } = toErrorResponse(notFound, String(event.context.requestId))
  event.res.status = status
  return body
})

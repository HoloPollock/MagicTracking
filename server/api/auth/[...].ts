import { defineHandler } from 'nitro/h3'
import { getAuth } from '../../auth'
import { AppError, toErrorResponse } from '../../utils/errors'

// Better Auth owns every /api/auth/** route (OAuth redirects, callbacks, session, sign-out).
// Its unknown-path 404s become our JSON `not_found`, like the rest of /api (#7).
export default defineHandler(async (event) => {
  const response = await (await getAuth()).handler(event.req)
  if (response.status !== 404) return response
  const { status, body } = toErrorResponse(
    new AppError('not_found', 'No such API route'),
    String(event.context.requestId),
  )
  event.res.status = status
  return body
})

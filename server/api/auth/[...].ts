import { defineHandler } from 'nitro/h3'
import { getAuth } from '../../auth'
import { AppError, toErrorResponse } from '../../utils/errors'

/**
 * The only Better Auth routes the app uses. Everything else it ships (update-user, change-email,
 * link-social, password routes, ...) answers our JSON 404, so nobody can store a name, an email,
 * or a link through it (owner decision #79).
 */
const ALLOWED = /^\/api\/auth\/(sign-in\/social|callback\/[a-z]+|get-session|sign-out)$/

export default defineHandler(async (event) => {
  const allowed = ALLOWED.test(event.url.pathname)
  const response = allowed ? await (await getAuth()).handler(event.req) : undefined
  if (response && response.status !== 404) return response
  const { status, body } = toErrorResponse(
    new AppError('not_found', 'No such API route'),
    String(event.context.requestId),
  )
  event.res.status = status
  return body
})

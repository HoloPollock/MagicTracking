import { defineHandler, getQuery } from 'nitro/h3'
import { toSignInError } from '../../auth/sign-in-error'

/**
 * GET /api/v1/sign-in-error: Better Auth's `onAPIError.errorURL`. Redirects to the sign-in page
 * with only a closed code; the provider's own code and description are dropped, never logged.
 */
export default defineHandler((event) => {
  const { error } = getQuery(event)
  const code = toSignInError(typeof error === 'string' ? error : null)
  return new Response(null, {
    status: 302,
    headers: { location: `/login?error=${code}`, 'cache-control': 'private, no-store' },
  })
})

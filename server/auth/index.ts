import { APIError } from 'better-auth'
import type { H3Event } from 'nitro/h3'
import { createAuth, type Auth } from './auth'

export { isTestModeEnabled } from './auth'

let instance: Auth | undefined

/**
 * The app's auth instance, built on first use so routes that need no database (health, the JSON
 * 404) keep working when DATABASE_URL or the auth secrets are absent.
 */
export async function getAuth(): Promise<Auth> {
  if (!instance) {
    const { db } = await import('../db/client')
    instance = createAuth(db, process.env)
  }
  return instance
}

/** The signed-in user for a request, or null. Membership is resolved separately (#69). */
export async function getCurrentUser(event: H3Event) {
  const auth = await getAuth()
  const session = await auth.api
    .getSession({ headers: event.req.headers, returnHeaders: true })
    .catch((error: unknown) => {
      const endedDuringRenewal = error instanceof APIError && error.status === 'UNAUTHORIZED'
      if (endedDuringRenewal) return null
      throw error
    })
  if (!session?.response) return null
  for (const cookie of session.headers.getSetCookie()) {
    event.res.headers.append('set-cookie', cookie)
    event.res.errHeaders.append('set-cookie', cookie)
  }
  return session.response.user
}

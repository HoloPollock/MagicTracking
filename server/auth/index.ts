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
export async function getCurrentUser(request: Request) {
  const auth = await getAuth()
  const result = await auth.api.getSession({ headers: request.headers })
  return result?.user ?? null
}

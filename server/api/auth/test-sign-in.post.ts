import { defineHandler } from 'nitro/h3'
import { getAuth, isTestModeEnabled } from '../../auth'
import { PLACEHOLDER_NAME } from '../../auth/login-data'
import { AppError } from '../../utils/errors'

/**
 * Test-mode sign-in for local and e2e runs: a session for a synthetic user, without OAuth or a
 * password. Only with AUTH_TEST_MODE=1 outside production; otherwise it does not exist (404).
 */
export default defineHandler(async (event) => {
  if (!isTestModeEnabled(process.env)) throw new AppError('not_found', 'No such API route')
  const ctx = await (await getAuth()).$context
  const user = await ctx.test.saveUser(
    ctx.test.createUser({
      email: `test-${crypto.randomUUID()}@users.invalid`,
      name: PLACEHOLDER_NAME,
      emailVerified: false,
    }),
  )
  const { cookies } = await ctx.test.login({ userId: user.id })
  for (const c of cookies) {
    const attributes = [
      `${c.name}=${c.value}`,
      `Path=${c.path}`,
      c.httpOnly !== false && 'HttpOnly',
      c.secure && 'Secure',
      `SameSite=${c.sameSite ?? 'Lax'}`,
      // testUtils gives `expires` in epoch seconds.
      c.expires && `Expires=${new Date(c.expires * 1000).toUTCString()}`,
    ]
    event.res.headers.append('set-cookie', attributes.filter(Boolean).join('; '))
  }
  return { userId: user.id }
})

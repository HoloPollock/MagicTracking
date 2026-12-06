import { createHash, timingSafeEqual } from 'node:crypto'
import { AppError } from './errors'

const digest = (value: string) => createHash('sha256').update(value).digest()

/**
 * Scheduled routes (#263) need `Authorization: Bearer <CRON_SECRET>`, which is what Vercel's
 * scheduler sends. With no secret configured the route refuses (503) rather than running open.
 * Both sides are hashed first, so the comparison is constant-time whatever their lengths.
 */
export function requireCronSecret(authorization: string | null, secret: string | undefined) {
  if (!secret) throw new AppError('unavailable', 'Scheduled jobs are not configured.')
  const expected = digest(`Bearer ${secret}`)
  if (!authorization || !timingSafeEqual(digest(authorization), expected)) {
    throw new AppError('unauthenticated', 'Missing or wrong scheduler credentials.')
  }
}

import { createHmac, timingSafeEqual } from 'node:crypto'
import { JOIN_STATE_TTL_SECONDS } from '../../shared/contracts/access'
import { isLocalHttp } from '../auth/auth'

/*
 * The pending invite across OAuth (#203, BACKEND_ARCHITECTURE §6 step 2): a cookie holding
 * `<invite id>.<issued-at seconds>.<HMAC>`, never the token. Only `POST /join` receives it.
 */

export const JOIN_STATE_COOKIE = 'mt_join'

export const joinStateCookieOptions = () => ({
  httpOnly: true,
  secure: !isLocalHttp(process.env.BETTER_AUTH_URL),
  sameSite: 'lax' as const,
  path: '/api/v1/join',
})

/**
 * Signed with the auth library's secret, as #203 decided; the `join-state:` prefix keeps these MACs
 * apart from any other use of it. Without a secret, join state cannot be trusted.
 */
export function joinStateSecret(): string {
  const secret = process.env.BETTER_AUTH_SECRET
  if (!secret) throw new Error('BETTER_AUTH_SECRET must be set to sign join state')
  return secret
}

const mac = (secret: string, payload: string) =>
  createHmac('sha256', secret).update(`join-state:${payload}`).digest('base64url')

export function signJoinState(inviteId: string, secret: string, now = new Date()): string {
  const payload = `${inviteId}.${Math.floor(now.getTime() / 1000)}`
  return `${payload}.${mac(secret, payload)}`
}

/** The invite id in a join-state cookie, or null when it is missing, forged, or expired. */
export function readJoinState(
  value: string | undefined,
  secret: string,
  now = new Date(),
): string | null {
  const [id, iat, sig, ...rest] = value?.split('.') ?? []
  if (!id || !iat || !sig || rest.length) return null
  const expected = Buffer.from(mac(secret, `${id}.${iat}`))
  const given = Buffer.from(sig)
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  const age = now.getTime() / 1000 - Number(iat)
  return age >= 0 && age < JOIN_STATE_TTL_SECONDS ? id : null
}

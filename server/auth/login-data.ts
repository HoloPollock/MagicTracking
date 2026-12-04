import { createHmac } from 'node:crypto'

/*
 * Minimal login data (BACKEND_ARCHITECTURE §6, owner decision #79). Pure: no Better Auth, DB, or
 * env imports, so every rule here is unit-tested directly.
 */

/** Stored as the auth user's name; the player's name lives only on the membership. */
export const PLACEHOLDER_NAME = 'Player'

/** Exactly trim + lowercase. No provider-specific rules (for example no Gmail dot removal). */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

/**
 * The auth email Better Auth stores and compares. A verified provider email becomes a keyed hash,
 * so the same real address from Google and Discord collides (refused, never linked) without being
 * readable. Anything unverified or missing gets a per-identity address that can never collide.
 */
export function authEmail(input: {
  provider: 'google' | 'discord'
  subject: string
  email: string | null | undefined
  verified: boolean
  hmacKey: string
}): string {
  if (input.verified && input.email) {
    const digest = createHmac('sha256', input.hmacKey)
      .update(normalizeEmail(input.email))
      .digest('hex')
    return `${digest}@hash.invalid`
  }
  return `${input.provider}-${input.subject}@users.invalid`
}

/**
 * The user fields Better Auth keeps from a provider profile: nothing personal. `image: undefined`
 * overrides the provider picture so the column stays NULL (enforced by `user_no_image_ck`).
 */
export type MinimalUser = {
  email: string
  emailVerified: false
  name: string
  image: undefined
}

const minimal = (email: string): MinimalUser => ({
  email,
  emailVerified: false,
  name: PLACEHOLDER_NAME,
  image: undefined,
})

/** `mapProfileToUser` for Google: the ID-token claims. Only `email_verified === true` counts. */
export function googleProfileToUser(
  profile: { sub: string; email?: string | null; email_verified?: unknown },
  hmacKey: string,
): MinimalUser {
  return minimal(
    authEmail({
      provider: 'google',
      subject: profile.sub,
      email: profile.email,
      verified: profile.email_verified === true,
      hmacKey,
    }),
  )
}

/** `mapProfileToUser` for Discord: phone-only accounts have a null email. */
export function discordProfileToUser(
  profile: { id: string; email?: string | null; verified?: unknown },
  hmacKey: string,
): MinimalUser {
  return minimal(
    authEmail({
      provider: 'discord',
      subject: profile.id,
      email: profile.email,
      verified: profile.verified === true,
      hmacKey,
    }),
  )
}

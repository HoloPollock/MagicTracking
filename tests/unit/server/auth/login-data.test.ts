import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  PLACEHOLDER_NAME,
  discordProfileToUser,
  googleProfileToUser,
  normalizeEmail,
} from '../../../../server/auth/login-data'

const key = 'test-key-not-a-secret-0123456789abcdef'
const hashed = (email: string) =>
  `${createHmac('sha256', key).update(email).digest('hex')}@hash.invalid`
const raw = 'Sam.Player+mtg@Example.com'

describe('normalizeEmail', () => {
  it('only trims and lowercases', () => {
    expect(normalizeEmail('  Sam.Player+mtg@Example.COM \n')).toBe('sam.player+mtg@example.com')
    // No Gmail dot or plus removal.
    expect(normalizeEmail('s.a.m+x@gmail.com')).toBe('s.a.m+x@gmail.com')
  })
})

describe('provider profiles → minimal user', () => {
  it('verified Google: keyed hash of the normalized email, nothing readable', () => {
    const user = googleProfileToUser({ sub: 'g1', email: raw, email_verified: true }, key)
    expect(user).toEqual({
      email: hashed('sam.player+mtg@example.com'),
      emailVerified: false,
      name: PLACEHOLDER_NAME,
      image: undefined,
    })
    expect(JSON.stringify(user).toLowerCase()).not.toContain('example.com')
  })

  it('unverified Google: per-subject address', () => {
    expect(googleProfileToUser({ sub: 'g1', email: raw, email_verified: false }, key).email).toBe(
      'google-g1@users.invalid',
    )
    // A truthy non-boolean is not "verified".
    expect(googleProfileToUser({ sub: 'g1', email: raw, email_verified: 'true' }, key).email).toBe(
      'google-g1@users.invalid',
    )
  })

  it('verified Discord: the same hash as Google for the same address', () => {
    const discord = discordProfileToUser({ id: 'd1', email: ` ${raw} `, verified: true }, key)
    const google = googleProfileToUser({ sub: 'g1', email: raw, email_verified: true }, key)
    expect(discord.email).toBe(google.email)
  })

  it('unverified Discord, and Discord with no email (phone-only), get per-subject addresses', () => {
    expect(discordProfileToUser({ id: 'd1', email: raw, verified: false }, key).email).toBe(
      'discord-d1@users.invalid',
    )
    expect(discordProfileToUser({ id: 'd2', email: null, verified: true }, key).email).toBe(
      'discord-d2@users.invalid',
    )
    expect(discordProfileToUser({ id: 'd3' }, key).email).toBe('discord-d3@users.invalid')
  })

  it('depends on the key, so a plain hash of a guessed address does not match', () => {
    const a = googleProfileToUser({ sub: 'g', email: raw, email_verified: true }, key).email
    const b = googleProfileToUser({ sub: 'g', email: raw, email_verified: true }, `${key}x`).email
    expect(a).not.toBe(b)
  })
})

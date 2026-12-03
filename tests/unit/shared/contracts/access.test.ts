import { describe, expect, it } from 'vitest'
import {
  INVITE_TOKEN_MAX,
  INVITE_TOKEN_MIN,
  accessResponseSchema,
  invitePreviewRequestSchema,
  invitePreviewResponseSchema,
  signInErrorSchema,
} from '../../../../shared/contracts/access'
import { toSignInError } from '../../../../server/auth/sign-in-error'

const ok = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: unknown) =>
  expect(schema.safeParse(value).success).toBe(true)
const bad = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: unknown) =>
  expect(schema.safeParse(value).success).toBe(false)
const token = 'a'.repeat(INVITE_TOKEN_MIN)

describe('pre-access contracts (#109)', () => {
  it('sign-in error codes are a closed set', () => {
    ok(signInErrorSchema, 'provider_conflict')
    ok(signInErrorSchema, 'sign_in_failed')
    bad(signInErrorSchema, 'account_not_linked')
    expect(signInErrorSchema.catch('sign_in_failed').parse('anything')).toBe('sign_in_failed')
  })

  it('maps Better Auth codes to the closed set, carrying nothing else', () => {
    expect(toSignInError('account_not_linked')).toBe('provider_conflict')
    for (const raw of ['invalid_code', 'state_not_found', 'sam@example.test', '', null]) {
      expect(toSignInError(raw)).toBe('sign_in_failed')
    }
  })

  it('access: valid examples parse; extra keys and mismatched team names are rejected', () => {
    ok(accessResponseSchema, { access: 'active', teamName: 'Test Team' })
    ok(accessResponseSchema, { access: 'removed', teamName: 'Test Team' })
    ok(accessResponseSchema, { access: 'none', teamName: null })
    bad(accessResponseSchema, { access: 'none', teamName: 'Test Team' })
    bad(accessResponseSchema, { access: 'removed', teamName: null })
    bad(accessResponseSchema, { access: 'banned', teamName: null })
    bad(accessResponseSchema, { access: 'removed', teamName: 'T', removedBy: 'm1' })
  })

  it('invite preview request: a length-capped token and nothing else', () => {
    ok(invitePreviewRequestSchema, { token })
    ok(invitePreviewRequestSchema, { token: 'A-_9'.repeat(INVITE_TOKEN_MAX / 4) })
    // Short or malformed tokens parse; the service previews them as `invalid`.
    ok(invitePreviewRequestSchema, { token: 'short=' })
    bad(invitePreviewRequestSchema, { token: 'a'.repeat(INVITE_TOKEN_MAX + 1) })
    bad(invitePreviewRequestSchema, { token: 42 })
    bad(invitePreviewRequestSchema, { token, teamId: 't1' })
  })

  it('invite preview response: a team name only when valid; no creator or counts', () => {
    ok(invitePreviewResponseSchema, { status: 'valid', teamName: 'Test Team' })
    for (const status of ['invalid', 'expired', 'revoked'])
      ok(invitePreviewResponseSchema, { status })
    bad(invitePreviewResponseSchema, { status: 'valid' })
    bad(invitePreviewResponseSchema, { status: 'expired', teamName: 'Test Team' })
    bad(invitePreviewResponseSchema, { status: 'valid', teamName: 'T', creator: 'Sam' })
    bad(invitePreviewResponseSchema, { status: 'used' })
  })
})

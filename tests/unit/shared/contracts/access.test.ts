import { describe, expect, it } from 'vitest'
import {
  INVITE_TOKEN_MAX,
  INVITE_TOKEN_MIN,
  accessResponseSchema,
  invitePreviewRequestSchema,
  invitePreviewResponseSchema,
  joinRequestSchema,
  joinResponseSchema,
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

  it('join request: a required name, an optional body token with the preview cap, nothing else', () => {
    const displayName = 'Ana'
    ok(joinRequestSchema, { displayName })
    ok(joinRequestSchema, { token, displayName })
    // #231: the name is required on both the cookie path and the signed-in path.
    bad(joinRequestSchema, {})
    bad(joinRequestSchema, { token })
    bad(joinRequestSchema, { token: 'a'.repeat(INVITE_TOKEN_MAX + 1), displayName })
    for (const extra of [{ teamId: 't1' }, { role: 'admin' }, { email: 'a@example.test' }])
      bad(joinRequestSchema, { token, displayName, ...extra })
  })

  it('join response: exactly six outcomes, a team name only on the first three (#203, #462)', () => {
    const teamId = '00000000-0000-4000-8000-000000000001'
    for (const outcome of ['joined', 'already_member']) {
      ok(joinResponseSchema, { outcome, teamId, teamName: 'Test Team' })
      bad(joinResponseSchema, { outcome, teamId: '', teamName: 'Test Team' })
      // Remove when `teamId` becomes required (follow-up to #462).
      ok(joinResponseSchema, { outcome, teamName: 'Test Team' })
    }
    ok(joinResponseSchema, { outcome: 'access_removed', teamName: 'Test Team' })
    bad(joinResponseSchema, { outcome: 'access_removed', teamId, teamName: 'Test Team' })
    for (const outcome of ['invalid', 'expired', 'revoked']) {
      ok(joinResponseSchema, { outcome })
      bad(joinResponseSchema, { outcome, teamName: 'Test Team' })
    }
    bad(joinResponseSchema, { outcome: 'joined' })
    bad(joinResponseSchema, { outcome: 'joined', teamId, teamName: 'T', role: 'member' })
    bad(joinResponseSchema, { outcome: 'valid', teamName: 'T' })
  })
})

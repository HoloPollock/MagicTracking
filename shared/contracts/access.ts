import { z } from 'zod'

/*
 * What the pre-access screens learn from the server (#109): why sign-in failed, why there is no
 * team access, and what an invite link leads to. None of it carries an email, a provider profile,
 * another member, or anything about the invite's creator.
 */

/**
 * `/login?error=<code>` after a failed OAuth sign-in. `provider_conflict`: the account's email
 * already belongs to the other provider, so the user signs in with the original one. Anything
 * else is `sign_in_failed`. Parse the query with `.catch` so an unknown value never breaks the page.
 */
export const SIGN_IN_ERROR_CODES = ['provider_conflict', 'sign_in_failed'] as const
export const signInErrorSchema = z.enum(SIGN_IN_ERROR_CODES)
export type SignInError = z.infer<typeof signInErrorSchema>

/** Where Better Auth sends OAuth failures; the server maps them to `/login?error=<code>`. */
export const SIGN_IN_ERROR_PATH = '/api/v1/sign-in-error'

/**
 * `GET /api/v1/access` for a signed-in user (401 without a session). `removed`: they had access
 * and an admin removed it, and `teamName` is that team. `none`: never a member, `teamName` null.
 */
export const accessResponseSchema = z.discriminatedUnion('access', [
  z.strictObject({ access: z.literal('active'), teamName: z.string() }),
  z.strictObject({ access: z.literal('removed'), teamName: z.string() }),
  z.strictObject({ access: z.literal('none'), teamName: z.null() }),
])
export type AccessResponse = z.infer<typeof accessResponseSchema>

/** Invite tokens are random base64url strings of this length range. */
export const INVITE_TOKEN_MIN = 32
export const INVITE_TOKEN_MAX = 128
export const INVITE_TOKEN_PATTERN = /^[A-Za-z0-9_-]+$/

/**
 * `POST /api/v1/invites/preview`. The token is in the body, never in a logged URL. Only the
 * length cap is a 422; a short or malformed token (a truncated paste) previews as `invalid`.
 */
export const invitePreviewRequestSchema = z.strictObject({
  token: z.string().max(INVITE_TOKEN_MAX),
})
export type InvitePreviewRequest = z.infer<typeof invitePreviewRequestSchema>

/**
 * Preview only; redemption is `POST /join` (M8). `revoked` also covers a link whose creator has
 * lost invitation authority (BACKEND_ARCHITECTURE §6).
 */
export const invitePreviewResponseSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('valid'), teamName: z.string() }),
  z.strictObject({ status: z.enum(['invalid', 'expired', 'revoked']) }),
])
export type InvitePreviewResponse = z.infer<typeof invitePreviewResponseSchema>

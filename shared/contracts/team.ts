import { z } from 'zod'
import { INVITE_TOKEN_MAX, INVITE_TOKEN_MIN, INVITE_TOKEN_PATTERN } from './access'
import { roleSchema } from './bootstrap'
import { idSchema, memberRefSchema, timestampSchema } from './common'

/*
 * M8 team administration: invite links and the roster (PRODUCT_DESIGN §4, BACKEND_ARCHITECTURE §6
 * and §8). Nothing here carries an email, provider, or user id (#79), and an invite list never
 * carries a token or its hash: the raw token goes to its creator once, in the create response.
 */

/** `POST /invites`. Links last seven days by default, or never expire. */
export const createInviteRequestSchema = z.strictObject({
  expiresIn: z.enum(['seven_days', 'never']),
})
export type CreateInviteRequest = z.infer<typeof createInviteRequestSchema>

/** One invite as `GET /invites` lists it. `expiresAt` is null for a link that never expires. */
export const inviteSchema = z.strictObject({
  id: idSchema,
  creator: memberRefSchema,
  status: z.enum(['active', 'expired', 'revoked']),
  expiresAt: timestampSchema.nullable(),
  createdAt: timestampSchema,
  revokedAt: timestampSchema.nullable(),
})
export type Invite = z.infer<typeof inviteSchema>

export const inviteListResponseSchema = z.strictObject({ invites: z.array(inviteSchema) })
export type InviteListResponse = z.infer<typeof inviteListResponseSchema>

/**
 * `POST /invites` response: the new invite plus its raw token, returned this once and never stored.
 * It is the token, not a link: the link's shape belongs to the frontend and waits on #159.
 */
export const createInviteResponseSchema = inviteSchema.extend({
  token: z.string().min(INVITE_TOKEN_MIN).max(INVITE_TOKEN_MAX).regex(INVITE_TOKEN_PATTERN),
})
export type CreateInviteResponse = z.infer<typeof createInviteResponseSchema>

/** One roster row for `GET /members`. Removed members stay listed so an admin can restore them. */
export const memberSchema = z.strictObject({
  membershipId: idSchema,
  displayName: z.string(),
  role: roleSchema,
  status: z.enum(['active', 'removed']),
  removedAt: timestampSchema.nullable(),
  isSelf: z.boolean(),
})
export type Member = z.infer<typeof memberSchema>

export const memberListResponseSchema = z.strictObject({ members: z.array(memberSchema) })
export type MemberListResponse = z.infer<typeof memberListResponseSchema>

/**
 * `PATCH /members/:id`: exactly one change, a new role, a removal (`status: 'removed'`), or a
 * restore (`status: 'active'`). A change that would leave the team without an active admin is 422
 * `validation_failed` with a `LAST_ADMIN` field error on `role` or `status`. Restoring an erased
 * member is 422 with an `ERASED` field error on `status`.
 */
export const updateMemberRequestSchema = z.union([
  z.strictObject({ role: roleSchema }),
  z.strictObject({ status: z.enum(['active', 'removed']) }),
])
export type UpdateMemberRequest = z.infer<typeof updateMemberRequestSchema>
export const LAST_ADMIN = 'last_admin'
/** Restoring a former member whose sign-in identity was erased (#261): they need a new invite. */
export const ERASED = 'erased'

import { describe, expect, it } from 'vitest'
import {
  createInviteRequestSchema,
  createInviteResponseSchema,
  inviteListResponseSchema,
  inviteSchema,
  LAST_ADMIN,
  memberListResponseSchema,
  memberSchema,
  updateMemberRequestSchema,
} from '../../../../shared/contracts/team'

type Schema = { safeParse: (v: unknown) => { success: boolean } }
const ok = (schema: Schema, value: unknown) => expect(schema.safeParse(value).success).toBe(true)
const bad = (schema: Schema, value: unknown) => expect(schema.safeParse(value).success).toBe(false)

const ts = '2026-12-04T18:00:00.000Z'
const invite = {
  id: 'i1',
  creator: { membershipId: 'm1', displayName: 'Sam' },
  status: 'active',
  expiresAt: ts,
  createdAt: ts,
  revokedAt: null,
} as const
const token = 'a'.repeat(43)
const member = {
  membershipId: 'm1',
  displayName: 'Sam',
  role: 'admin',
  status: 'active',
  removedAt: null,
  isSelf: true,
} as const

describe('team contracts: invites', () => {
  it('creates a link that lasts seven days or never, and nothing else', () => {
    ok(createInviteRequestSchema, { expiresIn: 'seven_days' })
    ok(createInviteRequestSchema, { expiresIn: 'never' })
    for (const expiresIn of ['30_days', '7', 7, null, undefined])
      bad(createInviteRequestSchema, { expiresIn })
    bad(createInviteRequestSchema, {})
    bad(createInviteRequestSchema, { expiresIn: 'never', role: 'admin' })
  })

  it('lists invites with status, creator, and expiry, including never-expiring and revoked ones', () => {
    ok(inviteSchema, invite)
    ok(inviteSchema, { ...invite, expiresAt: null })
    ok(inviteSchema, { ...invite, status: 'revoked', revokedAt: ts })
    ok(inviteSchema, { ...invite, status: 'expired' })
    bad(inviteSchema, { ...invite, status: 'used' })
    ok(inviteListResponseSchema, { invites: [invite] })
    ok(inviteListResponseSchema, { invites: [] })
  })

  it('never lists a token or its hash', () => {
    bad(inviteSchema, { ...invite, token })
    bad(inviteSchema, { ...invite, tokenHash: 'h' })
    bad(inviteListResponseSchema, { invites: [{ ...invite, token }] })
  })

  it('returns the raw token once on create, in the invite token shape', () => {
    ok(createInviteResponseSchema, { ...invite, token })
    bad(createInviteResponseSchema, invite)
    bad(createInviteResponseSchema, { ...invite, token: 'short' })
    bad(createInviteResponseSchema, { ...invite, token: `${'a'.repeat(42)}=` })
    bad(createInviteResponseSchema, { ...invite, token: 'a'.repeat(129) })
    bad(createInviteResponseSchema, { ...invite, token, tokenHash: 'h' })
  })
})

describe('team contracts: roster', () => {
  it('lists active and removed members with role and isSelf, and no email or provider', () => {
    ok(memberSchema, member)
    ok(memberSchema, { ...member, role: 'team_sharer', status: 'removed', removedAt: ts })
    ok(memberSchema, { ...member, role: 'member', isSelf: false })
    bad(memberSchema, { ...member, role: 'owner' })
    bad(memberSchema, { ...member, status: 'left' })
    for (const extra of ['email', 'provider', 'userId'])
      bad(memberSchema, { ...member, [extra]: 'x' })
    ok(memberListResponseSchema, { members: [member] })
  })

  it('takes exactly one change: a role, a removal, or a restore', () => {
    for (const role of ['member', 'team_sharer', 'admin']) ok(updateMemberRequestSchema, { role })
    ok(updateMemberRequestSchema, { status: 'removed' })
    ok(updateMemberRequestSchema, { status: 'active' })
    bad(updateMemberRequestSchema, {})
    bad(updateMemberRequestSchema, { role: 'admin', status: 'active' })
    bad(updateMemberRequestSchema, { role: 'owner' })
    bad(updateMemberRequestSchema, { status: 'left' })
    bad(updateMemberRequestSchema, { role: 'member', version: 1 })
  })

  it('names last-admin protection with a stable field error code', () => {
    expect(LAST_ADMIN).toBe('last_admin')
  })
})

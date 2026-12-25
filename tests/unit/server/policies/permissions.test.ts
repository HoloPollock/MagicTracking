import { describe, expect, it } from 'vitest'
import {
  canChangeAdmin,
  canCreateArchetype,
  canGenerateInvite,
  canManageArchetypes,
  canManageSeasons,
  canManageMembers,
  canManageOwn,
  canRevokeInvite,
  canViewTeam,
  type Viewer,
} from '../../../../server/policies/permissions'

const member: Viewer = { membershipId: 'm', role: 'member' }
const sharer: Viewer = { membershipId: 's', role: 'team_sharer' }
const admin: Viewer = { membershipId: 'a', role: 'admin' }

// PRODUCT_DESIGN §4: rows × [member, team sharer, admin].
describe('PRODUCT_DESIGN §4 capability table', () => {
  it.each([
    ['view team matches, decks, and results', canViewTeam, [true, true, true]],
    ['create a missing archetype', canCreateArchetype, [true, true, true]],
    ['generate invite links', canGenerateInvite, [false, true, true]],
    ['assign roles and remove member access', canManageMembers, [false, false, true]],
    ['rename or merge archetypes', canManageArchetypes, [false, false, true]],
    ['manage seasons', canManageSeasons, [false, false, true]],
  ] as const)('%s', (_, check, expected) => {
    expect([member, sharer, admin].map((v) => check(v))).toEqual(expected)
  })

  it('manage own matches and decks: owner only, and an admin cannot edit another player', () => {
    for (const viewer of [member, sharer, admin]) {
      expect(canManageOwn(viewer, viewer.membershipId)).toBe(true)
      expect(canManageOwn(viewer, 'someone-else')).toBe(false)
    }
  })

  it('revoke invite links: no for members, own for sharers, any for admins', () => {
    expect(canRevokeInvite(member, member.membershipId)).toBe(false)
    expect(canRevokeInvite(sharer, sharer.membershipId)).toBe(true)
    expect(canRevokeInvite(sharer, 'other')).toBe(false)
    expect(canRevokeInvite(admin, 'other')).toBe(true)
  })
})

describe('last active admin guard', () => {
  const target = { membershipId: 'a', role: 'admin' as const }

  it('blocks demoting or removing the last active admin', () => {
    expect(canChangeAdmin(target, { role: 'member' }, ['a'])).toBe(false)
    expect(canChangeAdmin(target, 'remove', ['a'])).toBe(false)
  })

  it('allows it while another active admin remains', () => {
    expect(canChangeAdmin(target, { role: 'team_sharer' }, ['a', 'b'])).toBe(true)
    expect(canChangeAdmin(target, 'remove', ['a', 'b'])).toBe(true)
  })

  it('does not restrict non-admin targets or keeping the admin role', () => {
    expect(canChangeAdmin({ membershipId: 'm', role: 'member' }, 'remove', ['a'])).toBe(true)
    expect(canChangeAdmin(target, { role: 'admin' }, ['a'])).toBe(true)
  })
})

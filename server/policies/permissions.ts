/*
 * PRODUCT_DESIGN §4 capability table as pure functions. Callers pass the viewer's resolved active
 * membership (never a client claim). Admin status grants team access and shared taxonomy; it never
 * grants write access to another player's matches or decks.
 */

import type { Role } from '../../shared/contracts/bootstrap'

export type { Role }

export type Viewer = { membershipId: string; role: Role }

/** Every active member can read the team's matches, decks, and results. */
export const canViewTeam: (viewer: Viewer) => boolean = () => true

/** Matches and decks are managed by their owner only, admins included. */
export const canManageOwn = (viewer: Viewer, ownerMembershipId: string): boolean =>
  viewer.membershipId === ownerMembershipId

/** Any member can add a missing archetype. */
export const canCreateArchetype: (viewer: Viewer) => boolean = () => true

export const canGenerateInvite = (viewer: Viewer): boolean =>
  viewer.role === 'team_sharer' || viewer.role === 'admin'

/** Team sharers revoke their own links; admins revoke any link. */
export const canRevokeInvite = (viewer: Viewer, creatorMembershipId: string): boolean =>
  viewer.role === 'admin' ||
  (viewer.role === 'team_sharer' && viewer.membershipId === creatorMembershipId)

/** Assign roles and remove member access. */
export const canManageMembers = (viewer: Viewer): boolean => viewer.role === 'admin'

/** Add, edit, or delete seasons, and set the team's timezone. */
export const canManageSeasons = (viewer: Viewer): boolean => viewer.role === 'admin'

/** Rename or merge archetypes. */
export const canManageArchetypes = (viewer: Viewer): boolean => viewer.role === 'admin'

/**
 * The last active admin cannot be demoted or removed, or the team would have nobody able to manage
 * it (BACKEND_ARCHITECTURE §6). `activeAdminIds` are the team's active admin memberships.
 * The caller must read them and write the change under a lock (or SERIALIZABLE), or two admins
 * demoting each other at once could both pass and leave none.
 */
export function canChangeAdmin(
  target: { membershipId: string; role: Role },
  change: { role: Role } | 'remove',
  activeAdminIds: readonly string[],
): boolean {
  const losesAdmin = change === 'remove' || change.role !== 'admin'
  if (target.role !== 'admin' || !losesAdmin) return true
  return activeAdminIds.some((id) => id !== target.membershipId)
}

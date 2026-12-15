import { vi } from 'vitest'
import type { BootstrapResponse } from '../../../shared/contracts/bootstrap'
import { loadSession, resetSessionForTests } from '../../../src/composables/useSession'

export const bootstrapFixture: BootstrapResponse = {
  viewer: {
    membershipId: '11111111-1111-4111-8111-111111111111',
    displayName: 'Sam',
    role: 'member',
  },
  team: { name: 'Test Team' },
  capabilities: { canInvite: false, canManageMembers: false, canManageArchetypes: false },
  formats: [],
  decks: [],
  rememberedDeckId: null,
  archetypes: [],
  flags: { example: false, multiTeam: false },
}

/** Puts the app's session in the signed-in member state, as after a successful bootstrap. */
export async function readySession(overrides: Partial<BootstrapResponse> = {}) {
  resetSessionForTests()
  const body = { ...bootstrapFixture, ...overrides }
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })),
  )
  await loadSession()
  vi.unstubAllGlobals()
}

/** A signed-in session with these flags on or off; the rest keep the fixture's values. */
export function withFlags(flags: Partial<BootstrapResponse['flags']>) {
  return readySession({ flags: { ...bootstrapFixture.flags, ...flags } })
}

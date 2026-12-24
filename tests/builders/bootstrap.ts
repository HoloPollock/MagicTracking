import {
  bootstrapResponseSchema,
  flagsSchema,
  type BootstrapResponse,
  type Viewer,
} from '../../shared/contracts/bootstrap'
import { FLAG_KEYS, type FlagKey } from '../../shared/flags'

export type FlagOverrides = Partial<Record<FlagKey, boolean>>

/** Every declared flag, off unless `over` turns it on. */
export const buildFlags = (over: FlagOverrides = {}) =>
  flagsSchema.parse({ ...Object.fromEntries(FLAG_KEYS.map((key) => [key, false])), ...over })

export type BootstrapOverrides = Partial<Omit<BootstrapResponse, 'viewer' | 'flags'>> & {
  viewer?: Partial<Viewer>
  flags?: FlagOverrides
}

/**
 * `GET /bootstrap`: a member with no decks. `viewer` and `flags` are merged into the defaults, and
 * the capabilities follow the viewer's role as on the server (PRODUCT_DESIGN §4).
 */
export function buildBootstrap({
  viewer,
  flags,
  ...over
}: BootstrapOverrides = {}): BootstrapResponse {
  const role = viewer?.role ?? 'member'
  return bootstrapResponseSchema.parse({
    viewer: {
      membershipId: '11111111-1111-4111-8111-111111111111',
      displayName: 'Sam',
      role,
      ...viewer,
    },
    team: { name: 'Test Team' },
    capabilities: {
      canInvite: role !== 'member',
      canManageMembers: role === 'admin',
      canManageArchetypes: role === 'admin',
    },
    formats: [],
    decks: [],
    rememberedDeckId: null,
    archetypes: [],
    flags: buildFlags(flags),
    ...over,
  } satisfies BootstrapResponse)
}

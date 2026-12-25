import {
  bootstrapResponseSchema,
  flagsSchema,
  type BootstrapResponse,
  type Viewer,
} from '../../shared/contracts/bootstrap'
import { FLAG_KEYS, type FlagKey } from '../../shared/flags'

export type FlagOverrides = Partial<Record<FlagKey, boolean>>

export const buildFlags = (over: FlagOverrides = {}) =>
  flagsSchema.parse({ ...Object.fromEntries(FLAG_KEYS.map((key) => [key, false])), ...over })

export type BootstrapOverrides = Partial<
  Omit<BootstrapResponse, 'viewer' | 'capabilities' | 'flags'>
> & {
  viewer?: Partial<Viewer>
  capabilities?: Partial<BootstrapResponse['capabilities']>
  flags?: FlagOverrides
}

export function buildBootstrap({
  viewer,
  capabilities,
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
      canManageSeasons: role === 'admin',
      ...capabilities,
    },
    formats: [],
    decks: [],
    rememberedDeckId: null,
    archetypes: [],
    flags: buildFlags(flags),
    ...over,
  } satisfies BootstrapResponse)
}

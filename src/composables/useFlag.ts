import { computed } from 'vue'
import type { FlagKey } from '../../shared/flags'
import { useSession } from './useSession'

/**
 * Whether a feature flag is on for the viewer, from the bootstrap (#260). Off until the bootstrap
 * loads and after sign-out. Cosmetic only: the server enforces every flag it guards.
 */
export function useFlag(key: FlagKey) {
  const { bootstrap } = useSession()
  return computed(() => bootstrap.value?.flags[key] ?? false)
}

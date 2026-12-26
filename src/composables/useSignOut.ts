import { nextTick } from 'vue'
import { useRouter } from 'vue-router'
import type { ApiError } from '../lib/api'
import { signOut } from './useSession'

/** Every Sign out ends on the sign-in page, which says so if the request failed (mockup 809). */
export function useSignOut() {
  const router = useRouter()
  async function leave(failure: ApiError | null) {
    await router.push({ name: 'login', query: failure ? { signout: 'failed' } : {} })
    if (!failure) return
    await nextTick()
    document.getElementById('main')?.focus()
  }
  return { leave, signOutAndLeave: async () => leave(await signOut()) }
}

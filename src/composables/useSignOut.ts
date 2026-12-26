import { nextTick } from 'vue'
import { useRouter } from 'vue-router'
import type { ApiError } from '../lib/api'
import { hideSigningOut, signOutFromPage, signOutPending } from './useSession'

export const signInPage = (signOutFailed: boolean) => ({
  name: 'login',
  query: signOutFailed ? { signout: 'failed' } : {},
})

/** Every Sign out ends on the sign-in page, which says so if the request failed (mockup 809). */
export function useSignOut() {
  const router = useRouter()
  async function leave(failure: ApiError | null) {
    // In the same step as the page change, so the page that was hidden never shows again.
    const stop = router.afterEach((_to, _from, stopped) => void (stopped || hideSigningOut()))
    try {
      await router.push(signInPage(failure !== null))
    } finally {
      stop()
      hideSigningOut()
    }
    await nextTick()
    document.getElementById('main')?.focus()
  }
  async function signOutAndLeave() {
    if (!signOutPending()) await leave(await signOutFromPage())
  }
  return { leave, signOutAndLeave }
}

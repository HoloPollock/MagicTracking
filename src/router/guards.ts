import type { Router } from 'vue-router'
import { setAuthFailureHandler } from '../lib/api'
import { clearPrivateState, loadSession, useSession } from '../composables/useSession'

/** A return path from the query, only if it is local to this app. */
export function safeNextPath(raw: unknown): string {
  // Control characters are rejected because browsers strip them (`/\t/evil` becomes `//evil`).
  return typeof raw === 'string' && /^\/(?![/\\])/.test(raw) && !/\p{Cc}/u.test(raw) ? raw : '/'
}

/**
 * Client guards are navigation feedback only; the server authorizes every request
 * (FRONTEND_ARCHITECTURE §3). Bare routes (login, join, access-required) are public.
 */
export function installSessionGuards(router: Router) {
  const { status: liveStatus } = useSession()

  router.beforeEach(async (to) => {
    // A signed-in member has no use for the sign-in screen.
    if (to.name === 'login' && liveStatus.value === 'ready') return safeNextPath(to.query.next)
    if (to.meta.bare) return true
    await loadSession()
    // The live status, not the first load's: sign-out or a lost session may have changed it since.
    const status = liveStatus.value
    if (status === 'unauthenticated') return { name: 'login', query: { next: to.fullPath } }
    if (status === 'no-access') return { name: 'access-required' }
    return true // ready, or failed: App shows the retry state instead of the page
  })

  router.afterEach((to) => {
    document.title = to.meta.title ? `${to.meta.title} · MagicTracking` : 'MagicTracking'
  })

  setAuthFailureHandler((code) => {
    // Only a session that was working; the bootstrap's own failure goes through the guard.
    if (liveStatus.value !== 'ready') return
    const { fullPath } = router.currentRoute.value
    if (code === 'unauthenticated') {
      clearPrivateState('unauthenticated')
      void router.push({ name: 'login', query: { next: fullPath } })
    } else {
      clearPrivateState('no-access')
      void router.push({ name: 'access-required' })
    }
  })
}

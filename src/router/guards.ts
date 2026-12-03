import type { Router } from 'vue-router'
import { setAuthFailureHandler } from '../lib/api'
import { clearPrivateState, loadSession, useSession } from '../composables/useSession'

/** A return path from the query, only if it is local to this app. */
export function safeNextPath(raw: unknown): string {
  return typeof raw === 'string' && /^\/(?![/\\])/.test(raw) ? raw : '/'
}

/**
 * Client guards are navigation feedback only; the server authorizes every request
 * (FRONTEND_ARCHITECTURE §3). Bare routes (login, join, access-required) are public.
 */
export function installSessionGuards(router: Router) {
  router.beforeEach(async (to) => {
    if (to.meta.bare) return true
    const status = await loadSession()
    if (status === 'unauthenticated') return { name: 'login', query: { next: to.fullPath } }
    if (status === 'no-access') return { name: 'access-required' }
    return true // ready, or failed: App shows the retry state instead of the page
  })

  router.afterEach((to) => {
    document.title = to.meta.title ? `${to.meta.title} · MagicTracking` : 'MagicTracking'
  })

  const { status } = useSession()
  setAuthFailureHandler((code) => {
    // Only a session that was working; the bootstrap's own failure goes through the guard.
    if (status.value !== 'ready') return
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

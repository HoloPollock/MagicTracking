import { nextTick } from 'vue'
import { START_LOCATION, type RouteLocationNormalized, type Router } from 'vue-router'
import { ApiError, setAuthFailureHandler, setRouteTeam, writesSettled } from '../lib/api'
import { localStore } from '../lib/storage'
import { useFlag } from '../composables/useFlag'
import {
  clearPrivateState,
  LAST_TEAM_KEY,
  loadSession,
  loadTeams,
  markLandingFailed,
  markTeamRemoved,
  sessionTeam,
  useSession,
  type SessionStatus,
} from '../composables/useSession'

/** A return path from the query, only if it is local to this app. */
export function safeNextPath(raw: unknown): string {
  // Control characters are rejected because browsers strip them (`/\t/evil` becomes `//evil`).
  return typeof raw === 'string' && /^\/(?![/\\])/.test(raw) && !/\p{Cc}/u.test(raw) ? raw : '/'
}

const UNAVAILABLE_TEAM_TITLES: Partial<Record<SessionStatus, string>> = {
  'team-not-found': 'Team not found',
  'team-removed': 'No longer on this team',
}

/**
 * Client guards are navigation feedback only; the server authorizes every request
 * (FRONTEND_ARCHITECTURE §3). Bare routes (login, join, access-required) are public; a
 * team route loads that team's bootstrap.
 */
export function installSessionGuards(router: Router) {
  const { status: liveStatus } = useSession()
  // Counts navigations from the moment they start (a newer one may still be held in a page's leave
  // guard, which runs before any global guard), so a guard that resumes after one does nothing.
  let navigations = 0
  const { push, replace } = router
  router.push = (to) => (navigations++, push(to))
  router.replace = (to) => (navigations++, replace(to))
  // Back, forward, and router.go.
  router.options.history.listen(() => {
    if (router.currentRoute.value !== START_LOCATION) navigations++
  })
  let opening: { nav: number; to: RouteLocationNormalized } | undefined
  const doneOpening = (to: RouteLocationNormalized) => {
    if (opening?.to === to) opening = undefined
  }

  setRouteTeam(() => {
    const { teamId } = router.currentRoute.value.params
    return typeof teamId === 'string' ? teamId : undefined
  })

  router.beforeEach(async (to) => {
    opening = { nav: navigations, to }
    // A signed-in member has no use for the sign-in screen.
    if (to.name === 'login' && liveStatus.value === 'ready') return safeNextPath(to.query.next)
    if (!to.meta.landing) return true
    // `/` and the old unprefixed paths go to the last team used here if it is still an active
    // one, else the oldest (MULTI_TEAM §2).
    const nav = navigations
    let teams
    try {
      teams = await loadTeams()
    } catch (error) {
      if (nav !== navigations) return true
      if (error instanceof ApiError && error.code === 'unauthenticated') {
        return { name: 'login', query: { next: to.fullPath } }
      }
      markLandingFailed()
      return true
    }
    if (nav !== navigations) return true
    const last = localStore.get(LAST_TEAM_KEY)
    const team = teams.find((t) => t.teamId === last) ?? teams[0]
    if (!team) return { name: 'access-required' }
    const rest = to.path === '/' || to.path === '/log' ? '' : to.path
    return { path: `/t/${encodeURIComponent(team.teamId)}${rest}`, query: to.query, hash: to.hash }
  })

  // After the pages' own leave guards, so a kept match draft switches nothing.
  router.beforeResolve(async (to, from) => {
    const { teamId } = to.params
    if (typeof teamId !== 'string') return true
    const nav = navigations
    // A switch waits for writes in flight, so the user always sees whether one saved.
    if (sessionTeam() !== null && sessionTeam() !== teamId) await writesSettled()
    // vue-router drops a superseded navigation itself. `false` would make it undo a Back as well,
    // which moves the address bar off the page on screen.
    if (nav !== navigations) return true
    await loadSession(teamId)
    if (nav !== navigations) return true
    // The live status, not the load's: sign-out or a lost session may have changed it since.
    if (liveStatus.value === 'unauthenticated')
      return { name: 'login', query: { next: to.fullPath } }
    if (to.meta.flag && liveStatus.value === 'ready' && !useFlag(to.meta.flag).value) {
      // The switcher can't know the other team's flags. Its "Try again" comes from the same address.
      if (from.name === to.name) return { name: 'logger', params: { teamId } }
      const pathMatch = to.path.split('/').slice(3)
      const { query, hash } = to
      return { name: 'team-not-found', params: { teamId, pathMatch }, query, hash }
    }
    return true // otherwise App shows the page, "Try again", or the team's failure page
  })

  function setTitle() {
    const { meta } = router.currentRoute.value
    const title = (!meta.bare && UNAVAILABLE_TEAM_TITLES[liveStatus.value]) || meta.title
    document.title = title ? `${title} · MagicTracking` : 'MagicTracking'
  }

  router.afterEach((to, _from, failure) => {
    doneOpening(to)
    if (!failure) setTitle()
  })
  router.onError((error, to) => {
    doneOpening(to)
    console.error(error) // vue-router logs it only when nothing listens
  })

  setAuthFailureHandler((code, team) => {
    // Only a session that was working; the bootstrap's own failure goes through the guard.
    if (liveStatus.value !== 'ready') return
    // A late answer for the team before a switch says nothing about this one.
    if (team && team !== sessionTeam()) return
    const { fullPath, meta } = router.currentRoute.value
    if (code === 'unauthenticated') {
      clearPrivateState('unauthenticated')
      const next = opening?.nav === navigations ? opening.to.fullPath : fullPath
      void nextTick(() => router.push({ name: 'login', query: { next } }))
    } else {
      markTeamRemoved() // App shows this team's access-removed page in place
      if (!meta.bare) setTitle()
    }
  })
}

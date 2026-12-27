import { nextTick, shallowRef } from 'vue'
import {
  START_LOCATION,
  type RouteLocation,
  type RouteLocationNormalized,
  type RouteLocationRaw,
  type Router,
} from 'vue-router'
import { ApiError, setAuthFailureHandler, setRouteTeam, writesSettled } from '../lib/api'
import { localStore } from '../lib/storage'
import { useFlag } from '../composables/useFlag'
import {
  clearPrivateState,
  dropOtherTeam,
  LAST_TEAM_KEY,
  loadSession,
  loadTeams,
  markLandingFailed,
  markTeamRemoved,
  sessionTeam,
  signOutPending,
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

const UNDO_TIMEOUT_MS = 1000

/** The page that didn't open from the one on screen, and how many failed since the message was last closed. */
export const failedPage = shallowRef<{ address: string; times: number } | null>(null)
/** After `popstate`, the browser scrolls back to where that entry was before it runs another task. */
const scrollRestored = () => new Promise((resolve) => setTimeout(resolve))
const withoutHash = ({ fullPath }: RouteLocation) => fullPath.split('#')[0]

/**
 * Client guards are navigation feedback only; the server authorizes every request
 * (FRONTEND_ARCHITECTURE §3). Bare routes (login, join, access-required) are public; a
 * team route loads that team's bootstrap.
 */
export function installSessionGuards(router: Router) {
  const { status: liveStatus, signingOutShown } = useSession()
  // Counts navigations from the moment they start (a newer one may still be held in a page's leave
  // guard, which runs before any global guard), so a guard that resumes after one does nothing.
  let navigations = 0
  failedPage.value = null
  // Every navigation since the last one that opened a page or was undone, the newest last, and any
  // older one the page's leave guard still holds. Back moves the address bar `steps` before any guard
  // runs; `stay` moves it back. `asked` (before redirects) and `opening` are set once the leave guards
  // let it through.
  let open: { address: string; steps: number; asked?: RouteLocation; opening?: string }[] = []
  const passed = new WeakSet<RouteLocation>() // every `asked`, so a late one never matches by address
  function start(to: RouteLocationRaw, steps = 0) {
    navigations++
    const { fullPath, params } = router.resolve(to)
    open.push({ address: fullPath, steps })
    const own = router.currentRoute.value.params.teamId
    // Only for another team: opening the slow one again shares its request.
    if (typeof own === 'string' && params.teamId !== sessionTeam()) dropOtherTeam(own)
  }
  let latestLoad: Promise<SessionStatus> | undefined
  let loadActedOn: typeof latestLoad
  const load = (teamId: string) => (latestLoad = loadSession(teamId))
  /** Nothing opens, so the page on screen may need its own team again after a dropped switch. */
  async function loadOwnTeam() {
    if (signOutPending()) return // its answer decides where to go
    const page = router.currentRoute.value
    const { teamId } = page.params
    if (typeof teamId !== 'string') return
    dropOtherTeam(teamId)
    const nav = navigations
    if (sessionTeam() === teamId && liveStatus.value === 'loading') void load(teamId)
    if (liveStatus.value !== 'unauthenticated') await latestLoad
    if (nav !== navigations) return
    if (latestLoad === loadActedOn && liveStatus.value !== 'unauthenticated') return
    const next = afterTeamLoad(page, page)
    showTeam()
    if (next !== true) void router.push(next)
  }
  const { history } = router.options
  const { push, replace } = router
  router.push = (to) => (start(to), push(to))
  router.replace = (to) => (start(to), replace(to))
  const shown = () => router.currentRoute.value !== START_LOCATION
  // Back, forward, and router.go. An entry the browser adds itself ("Skip to content", a typed hash)
  // has no delta: vue-router gives it the position of the entry before, so Back from it had none either.
  // Going to the same address again only replaces the entry.
  history.listen((to, from, { delta }) => {
    const added = !delta && to !== from
    if (added) {
      history.state.position = Number(history.state.position) + 1
      history.replace(history.location)
    }
    if (shown()) start(to, delta || Number(added))
  })
  // vue-router undoes a refused or failed Back even when a newer navigation has moved on from it, so
  // once a page is shown its silent moves are dropped and only `stay` undoes one.
  const go = history.go.bind(history)
  history.go = (steps, triggerListeners = true) => {
    if (triggerListeners || !shown()) go(steps, triggerListeners)
  }
  /** Resolves once the browser has run the last undo. A page opened before then is stepped back off. */
  let undone: Promise<unknown> | undefined
  function undo(steps: number) {
    const before = history.state
    go(-steps, false)
    const movedAtOnce = history.state !== before
    if (movedAtOnce) return
    undone = new Promise((resolve) => {
      window.addEventListener('popstate', resolve, { once: true })
      setTimeout(resolve, UNDO_TIMEOUT_MS)
    })
  }
  /** One a leave guard still holds ends later, and must not be taken for a newer one to its address. */
  function keepHeld() {
    open = open.filter((n) => !n.asked).map(({ address }) => ({ address, steps: 0 }))
  }
  /**
   * A navigation that opened nothing: if it was the newest, the address goes back to the page on
   * screen, and the answer is true.
   */
  function stay(to: RouteLocationNormalized) {
    const asked = to.redirectedFrom ?? to
    const index = open.findIndex((n) =>
      n.asked ? n.asked === asked : !passed.has(asked) && n.address === asked.fullPath,
    )
    if (index < 0) return false // a newer one has opened its page
    const [ended] = open.splice(index, 1)
    const newer = open[index]
    if (newer) {
      newer.steps += ended!.steps // it decides
      return false
    }
    const steps = open.reduce((sum, replaced) => sum + replaced.steps, ended!.steps)
    if (steps) undo(steps)
    keepHeld()
    void loadOwnTeam()
    return true
  }

  /**
   * While a sign-out waits for its answer, sign-in never opens early, and once "Signing out…" shows
   * nothing else does either (mockup 826). Another invite link is let through: /join checks it after.
   */
  function heldBySignOut(to: RouteLocationNormalized, from: RouteLocationNormalized) {
    const newLink = to.name === 'join' && from.name === 'join' && to.hash !== '#main'
    if (!signOutPending() || newLink) return false
    return signingOutShown.value || to.name === 'login'
  }

  setRouteTeam(() => {
    const { teamId } = router.currentRoute.value.params
    return typeof teamId === 'string' ? teamId : undefined
  })

  router.beforeEach(async (to) => {
    const asked = to.redirectedFrom ?? to
    passed.add(asked)
    const newest = open.at(-1)
    if (newest) Object.assign(newest, { asked, opening: to.fullPath })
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
    const nav = navigations
    await undone
    if (heldBySignOut(to, from)) return false
    const { teamId } = to.params
    if (typeof teamId !== 'string') return true
    // A switch waits for writes in flight, so the user always sees whether one saved.
    if (sessionTeam() !== null && sessionTeam() !== teamId) await writesSettled()
    if (heldBySignOut(to, from)) return false
    // vue-router drops a superseded navigation itself; `false` would also undo its Back (see `stay`).
    if (nav !== navigations) return true
    await load(teamId)
    return nav !== navigations || afterTeamLoad(to, from)
  })

  /** Where to go instead of a page whose team has loaded, or true to show it. */
  function afterTeamLoad(to: RouteLocationNormalized, from: RouteLocationNormalized) {
    // The live status, not the load's: sign-out or a lost session may have changed it since.
    if (liveStatus.value === 'unauthenticated')
      return { name: 'login', query: { next: to.fullPath } }
    if (to.meta.flag && liveStatus.value === 'ready' && !useFlag(to.meta.flag).value) {
      // The switcher can't know the other team's flags. Its "Try again" comes from the same address.
      const { teamId } = to.params
      if (from.name === to.name) return { name: 'logger', params: { teamId } }
      const pathMatch = to.path.split('/').slice(3)
      const { query, hash } = to
      return { name: 'team-not-found', params: { teamId, pathMatch }, query, hash }
    }
    return true // otherwise App shows the page, "Try again", or the team's failure page
  }

  function setTitle() {
    const { meta } = router.currentRoute.value
    const title = (!meta.bare && UNAVAILABLE_TEAM_TITLES[liveStatus.value]) || meta.title
    document.title = title ? `${title} · MagicTracking` : 'MagicTracking'
  }

  function showTeam() {
    const { teamId } = router.currentRoute.value.params
    if (typeof teamId === 'string' && latestLoad !== loadActedOn) {
      loadActedOn = latestLoad
      if (liveStatus.value === 'ready') localStore.set(LAST_TEAM_KEY, teamId)
    }
    setTitle()
  }

  router.afterEach((to, from, failure) => {
    if (failure) return void stay(to)
    if (withoutHash(to) !== withoutHash(from)) failedPage.value = null
    if (to.matched.at(-1) === from.matched.at(-1)) keepHeld()
    else open = [] // a page that has gone may never answer
    showTeam()
  })
  router.onError(async (error, to) => {
    const newest = stay(to)
    console.error(error) // vue-router logs it only when nothing listens
    if (!newest || !shown()) return
    const nav = navigations
    if (undone) await undone.then(scrollRestored)
    if (nav !== navigations) return
    failedPage.value = { address: to.fullPath, times: (failedPage.value?.times ?? 0) + 1 }
  })

  setAuthFailureHandler((code, team) => {
    if (signOutPending()) return // it may be what ended the session
    // Only a session that was working; the bootstrap's own failure goes through the guard.
    if (liveStatus.value !== 'ready') return
    // A late answer for the team before a switch says nothing about this one.
    if (team && team !== sessionTeam()) return
    const { fullPath, meta } = router.currentRoute.value
    if (code === 'unauthenticated') {
      clearPrivateState('unauthenticated')
      const next = open.at(-1)?.opening ?? fullPath
      void nextTick(() => router.push({ name: 'login', query: { next } }))
    } else {
      markTeamRemoved() // App shows this team's access-removed page in place
      if (!meta.bare) setTitle()
    }
  })
}

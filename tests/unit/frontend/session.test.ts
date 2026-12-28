// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi, type Mock } from 'vitest'
import type { Component } from 'vue'
import { createMemoryHistory, type Router } from 'vue-router'
import App from '../../../src/App.vue'
import {
  BOOTSTRAP_TIMEOUT_MS,
  clearPrivateState,
  LAST_TEAM_KEY,
  leaveFailedState,
  loadSession,
  onClearPrivateState,
  onClearTeamState,
  refreshSession,
  resetSessionForTests,
  sessionTeam,
  SIGN_OUT_QUIET_MS,
  signOut,
  useSession,
} from '../../../src/composables/useSession'
import type { TeamSummary } from '../../../shared/contracts/teams'
import { authClient } from '../../../src/lib/auth'
import { apiRequest, reportAuthFailure, teamPath } from '../../../src/lib/api'
import { createAppRouter } from '../../../src/router'
import { failedPage, installSessionGuards, safeNextPath } from '../../../src/router/guards'
import { z } from 'zod'
import {
  bootstrapFixture as bootstrap,
  API_PREFIX,
  TEST_TEAM_ID,
  teamRoute,
} from './session-fixture'
import { buildBootstrap } from '../../builders/bootstrap'
import { buildListedMatch } from '../../builders/matches'
import { buildTeam, buildTeams } from '../../builders/teams'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const apiError = (status: number, code: string) =>
  json(status, { error: { code, message: 'x', requestId: 'req-1' } })

const TEAM_B = '00000000-0000-4000-8000-0000000000bb'
const summary = (teamId: string, name: string) => buildTeam({ teamId, name })
/** `GET /teams` with these active teams, oldest membership first. */
const teamsList = (...teams: TeamSummary[]) => json(200, buildTeams({ teams }))
const myTeams = () => teamsList(summary(TEST_TEAM_ID, 'Test Team'), summary(TEAM_B, 'Team B'))

/** Routes on the endpoint path; `GET /teams` lists both test teams unless `route` answers it. */
function stubApi(route: (path: string, url: string) => Response | undefined) {
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url) => {
    const path = url.replace(API_PREFIX, '')
    return route(path, url) ?? (path === '/teams' ? myTeams() : apiError(500, 'internal'))
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

async function routerAt(path: string) {
  const router = createAppRouter(createMemoryHistory())
  installSessionGuards(router)
  await router.push(path)
  await router.isReady()
  return router
}

async function appAt(path: string) {
  const router = await routerAt(path)
  const wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body })
  const tryAgain = () => wrapper.findAll('button').find((b) => b.text() === 'Try again')
  return { router, tryAgain, text: () => wrapper.text() }
}

/** Holds the requests `held` picks until they are answered; the rest get a loaded team. */
function holdRequests(held: (url: string, init?: RequestInit) => boolean) {
  let answer: ((res: Response) => void) | undefined
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) =>
      held(url, init) ? new Promise<Response>((r) => (answer = r)) : json(200, bootstrap),
    ),
  )
  return {
    asked: () => vi.waitFor(() => expect(answer).toBeDefined()),
    answer: (res: Response) => answer!(res),
  }
}

/** Makes a page's code download as slowly as `download` settles, as on a first visit. */
function downloadPage(router: Router, name: string, download: Promise<unknown>) {
  const page = router.getRoutes().find((route) => route.name === name)!
  page.components!.default = () => download as Promise<Component>
}

/** Holds a page's download until the returned function makes it fail. */
function holdDownload(router: Router, name: string) {
  let fail!: (error: Error) => void
  downloadPage(router, name, new Promise((_resolve, reject) => (fail = reject)))
  return () => fail(new TypeError('offline'))
}

async function goBackTo(router: Router, address: string) {
  router.back()
  await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(address))
}

/** Any request from the page on screen that finds the sign-in ended. */
async function requestGets401() {
  stubApi(() => apiError(401, 'unauthenticated'))
  await expect(apiRequest(teamPath('/decks'), { schema: z.unknown() })).rejects.toThrow()
}

async function expectSignInFor(router: Router, next: string) {
  await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'))
  expect(router.currentRoute.value.query.next).toBe(next)
}

const REMEMBERED = [LAST_TEAM_KEY, 'mt:last-deck:m1', 'mt:last-deck:m2', 'mt:last-details:m1']
const remembered = () => REMEMBERED.filter((key) => localStorage.getItem(key) !== null)

enableAutoUnmount(afterEach)
beforeEach(() => {
  resetSessionForTests()
  localStorage.clear()
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('session bootstrap', () => {
  it('makes one request for concurrent callers', async () => {
    const fetch = stubApi(() => json(200, bootstrap))
    const [a, b] = await Promise.all([loadSession(TEST_TEAM_ID), loadSession(TEST_TEAM_ID)])

    expect([a, b]).toEqual(['ready', 'ready'])
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(useSession().bootstrap.value?.viewer.displayName).toBe('Sam')
  })

  it('gives the bootstrap a time limit and treats a timeout as a failed load', async () => {
    let signal: AbortSignal | null | undefined
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        signal = init.signal
        throw new DOMException('The operation timed out.', 'TimeoutError')
      }),
    )

    expect(await loadSession(TEST_TEAM_ID)).toBe('failed')
    expect(signal).toBeInstanceOf(AbortSignal) // the wrapper's timeout signal (tested in api.test.ts)
    expect(BOOTSTRAP_TIMEOUT_MS).toBeGreaterThan(0)
  })

  it('retries with a fresh request after a failed load', async () => {
    const fetch = stubApi(() => apiError(500, 'internal'))
    expect(await loadSession(TEST_TEAM_ID)).toBe('failed')
    expect(await loadSession(TEST_TEAM_ID)).toBe('failed')
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})

describe('route guards', () => {
  it('lets a member through to a team page', async () => {
    stubApi(() => json(200, bootstrap))
    const route = (await routerAt(teamRoute('/results'))).currentRoute.value
    expect(route.name).toBe('results')
    expect(route.params.teamId).toBe(TEST_TEAM_ID)
    expect(useSession().status.value).toBe('ready')
  })

  it('sends a signed-out visitor to login with a return path', async () => {
    stubApi(() => apiError(401, 'unauthenticated'))
    const route = (await routerAt(teamRoute('/matches/abc?x=1'))).currentRoute.value
    expect(route.name).toBe('login')
    expect(route.query.next).toBe(teamRoute('/matches/abc?x=1'))
  })

  it.each([
    ['opening a team', undefined],
    ['switching to one', teamRoute('/results')],
  ])('forgets what this browser remembered when %s gets a 401', async (_what, from) => {
    let signedIn = true
    stubApi((path) => {
      if (path !== '/bootstrap') return undefined
      return signedIn ? json(200, bootstrap) : apiError(401, 'unauthenticated')
    })
    const router = await routerAt(from ?? '/privacy')
    for (const key of REMEMBERED) localStorage.setItem(key, 'x')
    signedIn = false
    const asked = `/t/${TEAM_B}/results?view=team#main`
    await router.push(asked)

    expect(remembered()).toEqual([])
    expect(router.currentRoute.value.name).toBe('login')
    expect(router.currentRoute.value.query.next).toBe(asked)

    signedIn = true
    await router.push(safeNextPath(router.currentRoute.value.query.next))
    expect(router.currentRoute.value.fullPath).toBe(asked)
    expect(useSession().status.value).toBe('ready')
  })

  it.each([
    ['offline', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['a timeout', () => Promise.reject(new DOMException('Timed out.', 'TimeoutError'))],
    ['a 5xx', () => Promise.resolve(apiError(503, 'internal'))],
  ])('keeps what this browser remembered when the bootstrap fails with %s', async (_what, fail) => {
    for (const key of REMEMBERED) localStorage.setItem(key, 'x')
    vi.stubGlobal('fetch', vi.fn(fail))
    await routerAt(teamRoute('/results'))
    expect(useSession().status.value).toBe('failed')
    expect(remembered()).toEqual(REMEMBERED)
  })

  it('sends a signed-out visitor at / to login with a return path', async () => {
    stubApi(() => apiError(401, 'unauthenticated'))
    const route = (await routerAt('/')).currentRoute.value
    expect(route.name).toBe('login')
    expect(route.query.next).toBe('/')
  })

  it('sends a signed-in user with no active team to access-required', async () => {
    stubApi((path) => (path === '/teams' ? teamsList() : undefined))
    expect((await routerAt('/')).currentRoute.value.name).toBe('access-required')
  })

  it.each([
    [404, 'not_found', 'team-not-found'],
    [403, 'access_removed', 'team-removed'],
    [403, 'forbidden', 'team-removed'],
  ])('keeps a team URL that answers %i %s in place, as %s', async (status, code, state) => {
    stubApi(() => apiError(status, code))
    const route = (await routerAt(teamRoute('/results'))).currentRoute.value
    expect(route.name).toBe('results')
    expect(useSession().status.value).toBe(state)
    expect(useSession().bootstrap.value).toBeNull()
  })

  it.each(['/login', '/join#tok', '/access-required'])('%s needs no bootstrap', async (path) => {
    const fetch = stubApi(() => apiError(401, 'unauthenticated'))
    expect((await routerAt(path)).currentRoute.value.fullPath).toBe(path)
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    ['/results?a=1', '/results?a=1'],
    ['//evil.example', '/'],
    ['/\\evil.example', '/'],
    ['https://evil.example', '/'],
    ['/\t/evil.example', '/'],
    ['/%09/evil.example', '/%09/evil.example'],
    [undefined, '/'],
  ])('safeNextPath(%s) is %s', (raw, expected) => {
    expect(safeNextPath(raw)).toBe(expected)
  })
})

describe('landing', () => {
  it.each([
    ['/', ''],
    ['/log', ''],
    ['/results?view=team', '/results?view=team'],
    ['/matches/m1', '/matches/m1'],
    ['/decks?new=1', '/decks?new=1'],
    ['/team', '/team'],
    ['/admin/archetypes', '/admin/archetypes'],
  ])('sends %s to the last team used here when it is still active', async (from, to) => {
    localStorage.setItem(LAST_TEAM_KEY, TEAM_B)
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt(from)
    expect(router.currentRoute.value.fullPath).toBe(`/t/${TEAM_B}${to}`)
  })

  it('ignores a stale last team and goes to the oldest active one', async () => {
    localStorage.setItem(LAST_TEAM_KEY, '00000000-0000-4000-8000-0000000000cc')
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    expect((await routerAt('/results')).currentRoute.value.fullPath).toBe(teamRoute('/results'))
  })

  it('remembers the team of a page that loaded, and forgets it on sign-out', async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    vi.spyOn(authClient, 'signOut').mockResolvedValue()
    await routerAt(`/t/${TEAM_B}/decks`)
    expect(localStorage.getItem(LAST_TEAM_KEY)).toBe(TEAM_B)
    await signOut()
    expect(localStorage.getItem(LAST_TEAM_KEY)).toBeNull()
  })

  it('does not remember the team again after another tab signed out', async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt(teamRoute())
    localStorage.removeItem(LAST_TEAM_KEY)
    await router.push(teamRoute('/decks'))
    expect(localStorage.getItem(LAST_TEAM_KEY)).toBeNull()
  })

  it('does not remember a team left for a public page before its own page opened', async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt('/privacy')
    downloadPage(router, 'team-not-found', new Promise(() => undefined))
    void router.push(`/t/${TEAM_B}/seasons`) // it has no Seasons, so Page not found downloads
    await vi.waitFor(() => expect(useSession().status.value).toBe('ready'))
    await flushPromises()
    await router.push('/access-required')
    expect(router.currentRoute.value.path).toBe('/access-required')
    expect(localStorage.getItem(LAST_TEAM_KEY)).toBeNull()
  })

  it('remembers a team whose answer came while a public page was opening, once its page opens', async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt('/privacy')
    downloadPage(router, 'team-not-found', new Promise(() => undefined))
    void router.push(teamRoute('/seasons'))
    await vi.waitFor(() => expect(useSession().status.value).toBe('ready'))
    await flushPromises()
    await router.push('/access-required')
    await router.push(teamRoute())
    expect(localStorage.getItem(LAST_TEAM_KEY)).toBe(TEST_TEAM_ID)
  })

  it('keeps the last team when a page opens whose team fails to load', async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt(teamRoute())
    stubApi(() => apiError(500, 'internal'))
    await router.push(`/t/${TEAM_B}`)
    expect(router.currentRoute.value.params.teamId).toBe(TEAM_B)
    expect(localStorage.getItem(LAST_TEAM_KEY)).toBe(TEST_TEAM_ID)
  })

  it('shows "Try again" when the teams list fails to load', async () => {
    stubApi((path) => (path === '/teams' ? apiError(500, 'internal') : undefined))
    const router = await routerAt('/')
    expect(router.currentRoute.value.fullPath).toBe('/')
    expect(useSession().status.value).toBe('failed')
  })

  it('goes to login with / as the return path when a 401 ends a session that had a team open', async () => {
    stubApi((path) =>
      path === '/bootstrap' ? json(200, bootstrap) : apiError(401, 'unauthenticated'),
    )
    const router = await routerAt(teamRoute('/decks'))
    await router.push('/')
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'))
    expect(router.currentRoute.value.fullPath).toBe('/login?next=/')
  })

  const unauthenticated = () => apiError(401, 'unauthenticated')
  it.each([
    ['names a team', '/nope', myTeams, '/privacy', 'loading'],
    ['fails', '/nope', () => apiError(500, 'internal'), '/privacy', 'loading'],
    ['fails with a team open', teamRoute(), () => apiError(500, 'x'), '/privacy', 'ready'],
    ['is a 401', '/nope', unauthenticated, '/privacy', 'loading'],
    [
      'is a 401 that ends an open session',
      teamRoute(),
      unauthenticated,
      '/login?next=/privacy',
      'unauthenticated',
    ],
  ])(
    'leaves the page someone moved on to alone when the slow answer for / %s',
    async (_what, from, answer, address, status) => {
      stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
      const router = await routerAt(from)
      let answerTeams!: (res: Response) => void
      vi.stubGlobal(
        'fetch',
        vi.fn(() => new Promise<Response>((resolve) => (answerTeams = resolve))),
      )
      const landing = router.push('/')
      await vi.waitFor(() => expect(answerTeams).toBeDefined())
      await router.push('/privacy')
      stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
      answerTeams(answer())
      await landing
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe(address)
      expect(useSession().status.value).toBe(status)
    },
  )

  it.each([
    ['names a team', myTeams],
    ['fails', () => apiError(500, 'internal')],
  ])(
    'keeps the right address after Back twice past / when its slow answer %s',
    async (_w, answer) => {
      stubApi(() => apiError(500, 'internal'))
      const router = await routerAt('/privacy')
      await router.push('/')
      await router.push('/access-required')
      leaveFailedState()
      const teams = holdRequests((url) => url.endsWith('/teams'))
      router.back()
      await teams.asked()
      router.back()
      await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/privacy'))
      teams.answer(answer())
      await flushPromises()
      expect(router.currentRoute.value.path).toBe('/privacy')
      expect(router.options.history.location).toBe('/privacy')
      expect(useSession().status.value).toBe('loading')
    },
  )

  it('still opens the team when the address bar moves during the first load, as "Skip to content" does', async () => {
    const teams = holdRequests((url) => url.endsWith('/teams'))
    const history = createMemoryHistory()
    history.push('/#main')
    history.push('/')
    const router = createAppRouter(history)
    installSessionGuards(router)
    const load = router.push('/')
    await teams.asked()
    history.go(-1)
    teams.answer(myTeams())
    await load
    expect(router.currentRoute.value.fullPath).toBe(teamRoute())
  })
})

describe('switching teams', () => {
  it('clears every team cache and loads the new team’s bootstrap', async () => {
    const fetch = stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt(teamRoute('/results'))
    const cleared = vi.fn()
    onClearTeamState(cleared)

    await router.push(`/t/${TEAM_B}/results`)
    expect(cleared).toHaveBeenCalledOnce()
    expect(fetch.mock.calls.at(-1)![0]).toBe(`/api/v1/teams/${TEAM_B}/bootstrap`)
    expect(useSession().status.value).toBe('ready')
    expect(localStorage.getItem(LAST_TEAM_KEY)).toBe(TEAM_B)
  })

  it.each([
    ['Seasons when that team has it', true, '/seasons'],
    ['the Log when that team has Seasons off', false, ''],
  ])('from Seasons, opens the other team at %s', async (_where, seasons, page) => {
    stubApi((path, url) =>
      path === '/bootstrap'
        ? json(200, buildBootstrap({ flags: { seasons: seasons || !url.includes(TEAM_B) } }))
        : undefined,
    )
    const router = await routerAt(teamRoute('/seasons'))
    expect(router.currentRoute.value.name).toBe('seasons')
    await router.push(`/t/${TEAM_B}/seasons`)
    expect(router.currentRoute.value.path).toBe(`/t/${TEAM_B}${page}`)
    router.back()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe(teamRoute('/seasons')))
  })

  it('is not pulled back to a slow team without Seasons after going elsewhere', async () => {
    let answer!: (res: Response) => void
    stubApi(() => json(200, buildBootstrap({ flags: { seasons: true } })))
    const router = await routerAt(teamRoute('/seasons'))
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))),
    )
    const slow = router.push(`/t/${TEAM_B}/seasons`)
    await vi.waitFor(() => expect(answer).toBeDefined())
    await router.push('/privacy')
    answer(json(200, bootstrap))
    await slow
    expect(router.currentRoute.value.name).toBe('privacy')
  })

  it.each([
    ['loads', () => json(200, bootstrap), false],
    ['fails', () => apiError(500, 'internal'), false],
    ['still waits for a write', () => json(200, {}), true],
  ])(
    'keeps the right page and address after Back twice past a slow team that %s',
    async (_what, answer, writing) => {
      stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
      const router = await routerAt(teamRoute('/results'))
      await router.push(`/t/${TEAM_B}/decks`)
      await router.push(teamRoute('/team'))
      const slow = holdRequests((url, init) => url.includes(TEAM_B) || init?.method === 'POST')
      if (writing) void apiRequest(teamPath('/decks'), { method: 'POST', schema: z.unknown() })
      router.back()
      await slow.asked()
      await flushPromises()
      router.back()
      const { history } = router.options
      const expectFirstPage = () => {
        expect(router.currentRoute.value.fullPath).toBe(teamRoute('/results'))
        expect(history.location).toBe(teamRoute('/results'))
        expect(document.title).toBe('Results · MagicTracking')
        expect(sessionTeam()).toBe(TEST_TEAM_ID)
        expect(useSession().status.value).toBe('ready')
        expect(localStorage.getItem(LAST_TEAM_KEY)).toBe(TEST_TEAM_ID)
      }
      await vi.waitFor(expectFirstPage)
      slow.answer(answer())
      await flushPromises()
      expectFirstPage()
    },
  )

  it.each<[string, (router: Router) => unknown]>([
    ['a click on the page on screen', (router) => router.push(teamRoute('/team'))],
    ['a click a leave prompt refuses', (router) => router.push(teamRoute('/decks'))],
    ['a second Back a leave prompt refuses', (router) => router.back()],
    [
      'a click whose page fails to download',
      (router) => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined)
        downloadPage(router, 'admin-archetypes', Promise.reject(new TypeError('offline')))
        return router.push(teamRoute('/admin/archetypes')).catch(() => undefined)
      },
    ],
  ])('puts the address back when Back to a slow team is replaced by %s', async (what, go) => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt(teamRoute('/results'))
    await router.push(`/t/${TEAM_B}/decks`)
    await router.push(teamRoute('/team'))
    await router.push('/privacy')
    await goBackTo(router, teamRoute('/team'))
    const write = holdRequests((_url, init) => init?.method === 'POST')
    void apiRequest(teamPath('/decks'), { method: 'POST', schema: z.unknown() })
    router.back()
    await flushPromises()
    let answerPrompt: (leave: boolean) => void = () => undefined
    if (what.includes('prompt')) {
      const prompt = () => new Promise<boolean>((resolve) => (answerPrompt = resolve))
      router.currentRoute.value.matched.at(-1)!.leaveGuards.add(prompt)
    }
    void go(router)
    await flushPromises()
    write.answer(json(200, {}))
    await flushPromises()
    answerPrompt(false) // after the slow page change was dropped
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe(teamRoute('/team'))
    expect(router.options.history.location).toBe(teamRoute('/team'))
    expect(sessionTeam()).toBe(TEST_TEAM_ID)
  })

  /** Holds every page change away from the page on screen; answers come in the order asked. */
  function holdLeaving(router: Router) {
    const answers: ((leave: boolean) => void)[] = []
    router.currentRoute.value.matched
      .at(-1)!
      .leaveGuards.add(() => new Promise<boolean>((resolve) => answers.push(resolve)))
    return answers
  }

  describe('Back to a slow team that opens nothing (#806)', () => {
    const TEAM_A_NAME = bootstrap.team.name
    const teamB = () => json(200, buildBootstrap({ team: { name: 'Team B' } }))

    /** On team A's Team page, with Back already waiting for team B. */
    async function backToSlowTeam(page = '/team', target = '/decks') {
      stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
      const { router, tryAgain, text } = await appAt(teamRoute('/results'))
      await router.push(`/t/${TEAM_B}${target}`)
      await router.push(teamRoute(page))
      const slow = holdRequests((url) => url.includes(TEAM_B))
      router.back()
      await slow.asked()
      return { router, tryAgain, text, slow }
    }

    function expectOwnTeam(router: Router, page = '/team') {
      expect(router.currentRoute.value.fullPath).toBe(teamRoute(page))
      expect(router.options.history.location).toBe(teamRoute(page))
      expect(sessionTeam()).toBe(TEST_TEAM_ID)
      expect(useSession().status.value).toBe('ready')
      expect(useSession().bootstrap.value!.team.name).toBe(TEAM_A_NAME)
      expect(localStorage.getItem(LAST_TEAM_KEY)).toBe(TEST_TEAM_ID)
      expect(document.title).toBe('Team · MagicTracking')
    }

    const replacements: [string, (router: Router) => unknown][] = [
      ['a click on the page on screen', (router) => router.push(teamRoute('/team'))],
      [
        'a click a leave prompt refuses',
        (router) => {
          router.currentRoute.value.matched.at(-1)!.leaveGuards.add(() => false)
          return router.push(teamRoute('/results'))
        },
      ],
      [
        "a click to that team's page that fails to download",
        (router) => {
          vi.spyOn(console, 'error').mockImplementation(() => undefined)
          downloadPage(router, 'admin-archetypes', Promise.reject(new TypeError('offline')))
          return router.push(`/t/${TEAM_B}/admin/archetypes`).catch(() => undefined)
        },
      ],
    ]
    it.each(
      replacements.flatMap(([what, go]) =>
        [200, 500].flatMap((status) =>
          ['before', 'after'].map((when) => ({ what, go, status, when })),
        ),
      ),
    )(
      "keeps the page's own team when it answers $status $when $what",
      async ({ go, status, when }) => {
        const { router, slow } = await backToSlowTeam()
        const answer = () => slow.answer(status === 200 ? teamB() : apiError(500, 'internal'))
        if (when === 'before') answer()
        await go(router)
        if (when === 'after') answer()
        await flushPromises()
        expectOwnTeam(router)
      },
    )

    it('never shows the slow team on the old page while the page clicked next downloads', async () => {
      const { router, slow } = await backToSlowTeam()
      downloadPage(router, 'admin-archetypes', new Promise(() => undefined))
      void router.push(teamRoute('/admin/archetypes'))
      slow.answer(teamB())
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe(teamRoute('/team'))
      expect(useSession().bootstrap.value).toBeNull()
      expect(localStorage.getItem(LAST_TEAM_KEY)).toBe(TEST_TEAM_ID)
    })

    it.each([
      ['loads', teamB],
      ['fails', () => apiError(500, 'internal')],
    ])(
      'shows loading on the old page when the slow team %s before the page clicked next in it downloads',
      async (_what, answer) => {
        const { router, text, slow } = await backToSlowTeam()
        downloadPage(router, 'admin-archetypes', new Promise(() => undefined))
        void router.push(`/t/${TEAM_B}/admin/archetypes`)
        slow.answer(answer())
        await flushPromises()
        expect(router.currentRoute.value.fullPath).toBe(teamRoute('/team'))
        expect(text()).toContain('Loading your team…')
        expect(text()).not.toMatch(/Team B|Try again/)
      },
    )

    it('shows loading on the old page while Page not found downloads for the slow team', async () => {
      const { router, text, slow } = await backToSlowTeam('/team', '/seasons')
      downloadPage(router, 'team-not-found', new Promise(() => undefined))
      slow.answer(teamB())
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe(teamRoute('/team'))
      expect(text()).toContain('Loading your team…')
      expect(text()).not.toContain('Team B')
    })

    it('goes to sign-in when the slow team answers 401 before the page clicked next in it fails', async () => {
      const { router, slow } = await backToSlowTeam()
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const failDownload = holdDownload(router, 'admin-archetypes')
      router.push(`/t/${TEAM_B}/admin/archetypes`).catch(() => undefined)
      slow.answer(apiError(401, 'unauthenticated'))
      await flushPromises()
      failDownload()
      await expectSignInFor(router, teamRoute('/team'))
    })

    it('goes to sign-in when its own team answers 401 before the page clicked next fails', async () => {
      const { router } = await backToSlowTeam()
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const failDownload = holdDownload(router, 'admin-archetypes')
      const own = holdRequests((url) => url.endsWith('/bootstrap'))
      await router.push(teamRoute('/team'))
      await own.asked()
      router.push(teamRoute('/admin/archetypes')).catch(() => undefined)
      own.answer(apiError(401, 'unauthenticated'))
      await flushPromises()
      failDownload()
      await expectSignInFor(router, teamRoute('/team'))
    })

    /** On team A's Seasons, asking for team A again after a dropped switch to slow team B. */
    async function seasonsAskingAgain(clicked = '/seasons') {
      const flags = { seasons: true }
      stubApi((path) => (path === '/bootstrap' ? json(200, buildBootstrap({ flags })) : undefined))
      const router = await routerAt(teamRoute('/admin/archetypes'))
      await router.push(teamRoute('/seasons'))
      const slow = holdRequests((url) => url.includes(TEAM_B))
      void router.push(`/t/${TEAM_B}`)
      await slow.asked()
      const own = holdRequests((url) => url.endsWith('/bootstrap'))
      void router.push(teamRoute(clicked))
      await own.asked()
      return { router, own }
    }
    const withoutSeasons = () => json(200, buildBootstrap({ flags: { seasons: false } }))

    /** On team A's Seasons, with a click on Decks asking again after a re-read of the session. */
    async function seasonsAskingAfterRefresh() {
      const seasons = () => json(200, buildBootstrap({ flags: { seasons: true } }))
      stubApi((path) => (path === '/bootstrap' ? seasons() : undefined))
      const router = await routerAt(teamRoute('/seasons'))
      await refreshSession()
      const own = holdRequests((url) => url.endsWith('/bootstrap'))
      void router.push(teamRoute('/decks'))
      await own.asked()
      return { router, own }
    }

    const answers: [string, () => Response, string, string][] = [
      ['has lost Seasons: the Log opens', withoutSeasons, teamRoute(), 'Log a match'],
      [
        'has removed the viewer: the title says so',
        () => apiError(403, 'access_removed'),
        teamRoute('/seasons'),
        'No longer on this team',
      ],
    ]
    const askedAgainBy: [string, () => ReturnType<typeof seasonsAskingAgain>][] = [
      ['a click on the page on screen', seasonsAskingAgain],
      ['a click on another page', () => seasonsAskingAgain('/decks')],
      ['a click after a re-read of the session', seasonsAskingAfterRefresh],
    ]
    it.each(answers.flatMap((row) => askedAgainBy.map((by) => [...by, ...row] as const)))(
      'acts on its own team, asked again by %s, answering before the page clicked next fails',
      async (_by, ask, _what, answer, address, title) => {
        const { router, own } = await ask()
        vi.spyOn(console, 'error').mockImplementation(() => undefined)
        const failDownload = holdDownload(router, 'admin-archetypes')
        router.push(teamRoute('/admin/archetypes')).catch(() => undefined)
        own.answer(answer())
        await flushPromises()
        failDownload()
        await vi.waitFor(() => expect(document.title).toBe(`${title} · MagicTracking`))
        expect(router.currentRoute.value.fullPath).toBe(address)
      },
    )

    const changesThatOpenNothing: [string, (router: Router) => () => void][] = [
      [
        'a leave prompt refuses it',
        (router) => {
          const page = router.currentRoute.value.matched.at(-1)!
          let refuse!: () => void
          const prompt = () => new Promise<boolean>((resolve) => (refuse = () => resolve(false)))
          page.leaveGuards.add(prompt)
          void router.push(teamRoute('/decks'))
          page.leaveGuards.delete(prompt)
          return () => refuse()
        },
      ],
      [
        'it is a Back that fails to download',
        (router) => {
          const fail = holdDownload(router, 'admin-archetypes')
          router.back()
          return fail
        },
      ],
      [
        'Privacy fails to download',
        (router) => {
          const fail = holdDownload(router, 'privacy')
          router.push('/privacy').catch(() => undefined)
          return fail
        },
      ],
    ]
    it.each(
      answers.flatMap(([what, ...row]) =>
        changesThatOpenNothing.map(([how, start]) => [how, what, start, ...row] as const),
      ),
    )(
      'after a newer page change ends (%s), acts on its own team, which answered meanwhile: it %s',
      async (_how, _what, start, answer, address, title) => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined)
        const { router, own } = await seasonsAskingAgain()
        const end = start(router)
        await flushPromises()
        own.answer(answer())
        await flushPromises()
        expect(router.currentRoute.value.fullPath).toBe(teamRoute('/seasons'))
        expect(document.title).toBe('Seasons · MagicTracking')
        end()
        await vi.waitFor(() => expect(document.title).toBe(`${title} · MagicTracking`))
        expect(router.currentRoute.value.fullPath).toBe(address)
        expect(router.options.history.location).toBe(address)
      },
    )

    it.each(['before', 'after'])(
      'opens and remembers its own team when access is back and the page clicked next fails %s it answers',
      async (when) => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined)
        stubApi(() => apiError(403, 'access_removed'))
        const router = await routerAt(teamRoute())
        expect(document.title).toBe('No longer on this team · MagicTracking')
        const own = holdRequests((url) => url.endsWith('/bootstrap'))
        void router.push(teamRoute('/decks'))
        await own.asked()
        const failDownload = holdDownload(router, 'admin-archetypes')
        router.push(teamRoute('/admin/archetypes')).catch(() => undefined)
        await flushPromises()
        const steps = [failDownload, () => own.answer(json(200, bootstrap))]
        for (const step of when === 'before' ? steps : steps.reverse()) {
          step()
          await flushPromises()
        }
        expect(router.currentRoute.value.fullPath).toBe(teamRoute())
        expect(document.title).toBe('Log a match · MagicTracking')
        expect(localStorage.getItem(LAST_TEAM_KEY)).toBe(TEST_TEAM_ID)
      },
    )

    it('says the viewer is no longer on its own team when that answers so as it loads again', async () => {
      const { own } = await seasonsAskingAgain()
      own.answer(apiError(403, 'access_removed'))
      await flushPromises()
      expect(document.title).toBe('No longer on this team · MagicTracking')
    })

    it('still opens the page clicked next when its own team answers meanwhile without Seasons', async () => {
      const { router, own } = await seasonsAskingAgain()
      let finish!: (page: Component) => void
      downloadPage(router, 'decks', new Promise<Component>((resolve) => (finish = resolve)))
      void router.push(teamRoute('/decks'))
      own.answer(withoutSeasons())
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe(teamRoute('/seasons'))
      finish({ render: () => null })
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe(teamRoute('/decks'))
    })

    it.each([
      ['nothing else opened', undefined],
      ['another change opened the page again', '/seasons#main'],
    ])(
      'stays when a later change is refused after Seasons goes off, once %s',
      async (_what, next) => {
        const { router, own } = await seasonsAskingAgain()
        if (next) void router.push(teamRoute(next))
        own.answer(json(200, buildBootstrap({ flags: { seasons: true } })))
        await flushPromises()
        expect(useSession().status.value).toBe('ready')
        stubApi((path) => (path === '/bootstrap' ? withoutSeasons() : undefined))
        await refreshSession()
        // Gives in after a few, so asking without end fails this test instead of hanging it.
        const prompt: Mock<() => boolean> = vi.fn(() => prompt.mock.calls.length > 3)
        router.currentRoute.value.matched.at(-1)!.leaveGuards.add(prompt)
        await router.push(teamRoute('/decks'))
        await flushPromises()
        expect(prompt).toHaveBeenCalledOnce()
        expect(router.currentRoute.value.fullPath).toBe(teamRoute(next ?? '/seasons'))
      },
    )

    it('remembers its own team, not one whose page never opened, when both that page and its own team fail', async () => {
      const { router, text, slow } = await backToSlowTeam()
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const failDownload = holdDownload(router, 'admin-archetypes')
      router.push(`/t/${TEAM_B}/admin/archetypes`).catch(() => undefined)
      slow.answer(teamB())
      await flushPromises()
      stubApi(() => apiError(500, 'internal'))
      failDownload()
      await vi.waitFor(() => expect(useSession().status.value).toBe('failed'))
      await vi.waitFor(() =>
        expect(text()).toMatch(/Couldn't open that page.*Couldn't load MagicTracking/s),
      )
      expect(router.currentRoute.value.fullPath).toBe(teamRoute('/team'))
      expect(localStorage.getItem(LAST_TEAM_KEY)).toBe(TEST_TEAM_ID)
    })

    it('shows "Try again" when its own team fails to load again, and that loads it', async () => {
      const { router, tryAgain } = await backToSlowTeam()
      stubApi(() => apiError(500, 'internal'))
      await router.push(teamRoute('/team'))
      await flushPromises()
      expect(sessionTeam()).toBe(TEST_TEAM_ID)
      stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
      await tryAgain()!.trigger('click')
      await vi.waitFor(() => expectOwnTeam(router))
    })

    it('goes to sign-in when the sign-in is gone as its own team loads again', async () => {
      const { router } = await backToSlowTeam()
      stubApi(() => apiError(401, 'unauthenticated'))
      await router.push(teamRoute('/team'))
      await expectSignInFor(router, teamRoute('/team'))
    })

    it('opens the Log when its own team has lost Seasons as it loads again', async () => {
      const flags = { seasons: true }
      stubApi((path) => (path === '/bootstrap' ? json(200, buildBootstrap({ flags })) : undefined))
      const router = await routerAt(teamRoute('/seasons'))
      const slow = holdRequests((url) => url.includes(TEAM_B)) // answers without Seasons
      void router.push(`/t/${TEAM_B}`)
      await slow.asked()
      await router.push(teamRoute('/seasons'))
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(teamRoute()))
      expect(sessionTeam()).toBe(TEST_TEAM_ID)
    })

    it('gets its own team back when a prompt refuses the Log that replaces a missing Seasons', async () => {
      stubApi((path, url) =>
        path === '/bootstrap'
          ? json(200, buildBootstrap({ flags: { seasons: !url.includes(TEAM_B) } }))
          : undefined,
      )
      const router = await routerAt(teamRoute('/seasons'))
      // The same page for another team is an update, so only the Log asks.
      const prompt = vi.fn(() => false)
      router.currentRoute.value.matched.at(-1)!.leaveGuards.add(prompt)
      await router.push(`/t/${TEAM_B}/seasons`)
      await flushPromises()
      expect(prompt).toHaveBeenCalledOnce()
      expect(router.currentRoute.value.fullPath).toBe(teamRoute('/seasons'))
      expect(sessionTeam()).toBe(TEST_TEAM_ID)
      expect(useSession().status.value).toBe('ready')
    })

    it.each([
      ['nothing replaces it', () => undefined],
      ['the same team is opened again', (router: Router) => router.push(`/t/${TEAM_B}/results`)],
    ])('asks for the slow team once when %s', async (_what, go) => {
      const { router, slow } = await backToSlowTeam()
      void go(router)
      await flushPromises()
      slow.answer(teamB())
      await vi.waitFor(() => expect(router.currentRoute.value.params.teamId).toBe(TEAM_B))
      const urls = vi.mocked(fetch).mock.calls.map(([url]) => String(url))
      expect(urls.filter((url) => url.endsWith('/bootstrap'))).toHaveLength(1)
      expect(useSession().bootstrap.value!.team.name).toBe('Team B')
    })
  })

  describe('a page that fails to download from the one on screen', () => {
    const alerts = () => [...document.querySelectorAll('[role="alert"]')]
    const title = () =>
      alerts().map((alert) => alert.querySelector('.mt-alert__title')!.textContent)
    const button = (name: string) =>
      [...document.querySelectorAll<HTMLElement>('[role="alert"] button')].find(
        (b) => (b.getAttribute('aria-label') ?? b.textContent.trim()) === name,
      )!
    const FIRST = "Couldn't open that page"
    const AGAIN = "Still couldn't open that page"

    async function logAfterDecks() {
      stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const app = await appAt('/privacy')
      app.router.options.history.push(teamRoute('/decks?from=link'))
      await app.router.push(teamRoute())
      const fails = (name: string) =>
        downloadPage(app.router, name, Promise.reject(new TypeError('offline')))
      const tap = async (path: string) => {
        await app.router.push(path).catch(() => undefined)
        await flushPromises()
      }
      return { ...app, fails, tap }
    }

    it('says so first in the page after Back, and Try again loads its full address', async () => {
      const { router, fails } = await logAfterDecks()
      const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined)
      fails('decks')
      router.back()
      await vi.waitFor(() => expect(title()).toEqual([FIRST]))
      expect(document.querySelector('main')!.firstElementChild).toBe(alerts()[0])
      expect(router.options.history.location).toBe(teamRoute())
      button('Try again').click()
      expect(assign).toHaveBeenCalledExactlyOnceWith(teamRoute('/decks?from=link'))
      expect(title()).toEqual([FIRST])
    })

    it('says so after Forward', async () => {
      const { router, fails } = await logAfterDecks()
      router.options.history.push('/access-required')
      router.options.history.go(-1, false)
      fails('access-required')
      router.forward()
      await vi.waitFor(() => expect(title()).toEqual([FIRST]))
      expect(router.options.history.location).toBe(teamRoute())
    })

    it('swaps in a new alert for the next failure, keeps focus, and starts over once closed', async () => {
      const { fails, tap } = await logAfterDecks()
      fails('decks')
      await tap(teamRoute('/decks'))
      const [first] = alerts()
      button('Try again').focus()
      fails('results')
      await tap(teamRoute('/results'))
      expect(title()).toEqual([AGAIN])
      expect(alerts()[0]).not.toBe(first)
      expect(document.activeElement).toBe(button('Try again'))

      button('Close message').click()
      await flushPromises()
      expect(title()).toEqual([])
      expect(document.activeElement!.id).toBe('main')
      await tap(teamRoute('/decks'))
      expect(title()).toEqual([FIRST])
      expect(document.activeElement!.id).toBe('main')
    })

    it('goes away when another page or a filter opens, but not for "Skip to content"', async () => {
      const { fails, tap } = await logAfterDecks()
      fails('decks')
      await tap(teamRoute('/decks'))
      await tap(teamRoute('#main'))
      expect(title()).toEqual([FIRST])
      await tap(teamRoute('?format=modern'))
      expect(title()).toEqual([])
      await tap(teamRoute('/decks'))
      expect(title()).toEqual([FIRST])
      await tap('/privacy')
      expect(title()).toEqual([])
    })

    it.each(['opened', 'still downloading', 'failed first', 'the page already here'])(
      'says nothing about a tap whose newer one is %s',
      async (newer) => {
        const { router, tap, fails } = await logAfterDecks()
        const failDecks = holdDownload(router, 'decks')
        router.push(teamRoute('/decks')).catch(() => undefined)
        await flushPromises()
        if (newer === 'failed first') fails('results')
        if (newer === 'still downloading') {
          downloadPage(router, 'results', new Promise(() => undefined))
          void router.push(teamRoute('/results'))
        } else if (newer === 'opened') await tap('/privacy')
        else await tap(newer === 'failed first' ? teamRoute('/results') : teamRoute())
        const before = title()
        failDecks()
        await flushPromises()
        expect(title()).toEqual(before)
        expect(before).toEqual(newer === 'failed first' ? [FIRST] : [])
      },
    )

    it('is not repeated over "Loading your team…" during a team switch', async () => {
      const { router, fails, tap, text } = await logAfterDecks()
      fails('decks')
      await tap(teamRoute('/decks'))
      expect(title()).toEqual([FIRST])
      const teamB = holdRequests((url) => url.includes(TEAM_B))
      const switched = router.push(`/t/${TEAM_B}`)
      await teamB.asked()
      await flushPromises()
      expect(text()).toContain('Loading your team…')
      expect(title()).toEqual([])
      teamB.answer(json(200, bootstrap))
      await switched
      await flushPromises()
      expect(title()).toEqual([])
    })

    it('keeps the part after # when Try again opens the page', async () => {
      const { router, fails, tap } = await logAfterDecks()
      const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined)
      fails('join')
      await tap('/join#invite-token')
      expect(router.currentRoute.value.fullPath).toBe(teamRoute())
      button('Try again').click()
      expect(assign).toHaveBeenCalledExactlyOnceWith('/join#invite-token')
    })

    it('says so when Try again on an old address finds the team but not the page', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined)
      stubApi((path) => (path === '/teams' ? apiError(500, 'internal') : undefined))
      const { router, tryAgain, text } = await appAt('/decks')
      stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
      const failDecks = holdDownload(router, 'decks')
      await tryAgain()!.trigger('click')
      await flushPromises()
      expect(text()).toContain('Loading your team…')
      expect(title()).toEqual([])

      failDecks()
      await flushPromises()
      expect(title()).toEqual(["Couldn't load MagicTracking"])
      expect(text()).not.toContain('Loading your team…')
      expect(document.activeElement!.id).toBe('main')
      expect(reload).not.toHaveBeenCalled()
      await tryAgain()!.trigger('click')
      expect(reload).toHaveBeenCalledOnce()
      expect(router.options.history.location).toBe('/decks')
    })

    it('is not on the "Signing out…" page', async () => {
      const { fails, tap } = await logAfterDecks()
      fails('decks')
      await tap(teamRoute('/decks'))
      expect(title()).toEqual([FIRST])
      const signOutAnswer = holdRequests((url) => url === '/api/auth/sign-out')
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      onTestFinished(() => void vi.useRealTimers())
      const signOutButton = [...document.querySelectorAll('button')].find(
        (b) => b.textContent.trim() === 'Sign out',
      )!
      signOutButton.click()
      await flushPromises()
      vi.advanceTimersByTime(SIGN_OUT_QUIET_MS)
      await flushPromises()
      expect(document.querySelector('h1')!.textContent).toBe('Signing out…')
      expect(title()).toEqual([])
      signOutAnswer.answer(json(200, {}))
      await flushPromises()
    })

    it.each(['/login', '/privacy', '/nothing-here'])('says so on %s', async (path) => {
      stubApi(() => apiError(401, 'unauthenticated'))
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const { router } = await appAt(path)
      downloadPage(router, 'access-required', Promise.reject(new TypeError('offline')))
      await router.push('/access-required').catch(() => undefined)
      await flushPromises()
      expect(title()).toEqual([FIRST])
    })
  })

  it('puts the address back when Back fails before any page has opened', async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const history = createMemoryHistory()
    history.push(teamRoute('/results'))
    history.push(teamRoute('/decks'))
    const router = createAppRouter(history)
    installSessionGuards(router)
    downloadPage(router, 'results', Promise.reject(new TypeError('offline')))
    downloadPage(router, 'decks', Promise.reject(new TypeError('offline')))
    await router.push(teamRoute('/decks')).catch(() => undefined)
    const loaded = history.location
    router.back()
    await flushPromises()
    expect(history.location).toBe(loaded)
  })

  it.each([
    ['refused after', true, true],
    ['refused before', true, false],
    ['failed after', false, true],
    ['failed before', false, false],
  ])(
    'names the page a second Back opened when the first Back is %s it opens',
    async (_what, ask, late) => {
      stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const router = await routerAt('/privacy')
      router.options.history.push(teamRoute('/results'))
      await router.push(teamRoute('/team'))
      let failDownload!: (error: Error) => void
      downloadPage(router, 'results', new Promise((_resolve, reject) => (failDownload = reject)))
      const answers = holdLeaving(router)
      router.back()
      await flushPromises()
      if (!ask) answers[0]!(true)
      await flushPromises()
      router.back()
      await flushPromises()
      const endFirst = () => (ask ? answers[0]!(false) : failDownload(new TypeError('offline')))
      const openSecond = () => answers[1]!(true)
      for (const step of late ? [openSecond, endFirst] : [endFirst, openSecond]) {
        step()
        await flushPromises()
      }
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/privacy'))
      expect(router.options.history.location).toBe('/privacy')
    },
  )

  it.each([
    ['opens', `/t/${TEAM_B}/results`, true],
    ['is refused', teamRoute('/team'), false],
  ])(
    'names the right page when a Back that ends the first of two refused ones %s',
    async (_what, page, leave) => {
      stubApi((path) => (path.endsWith('/bootstrap') ? json(200, bootstrap) : undefined))
      const router = await routerAt('/privacy')
      const results = `/t/${TEAM_B}/results`
      router.options.history.push(results)
      await router.push(teamRoute('/team'))
      await router.push('/access-required') // an undo that moves too far would reach it
      await goBackTo(router, teamRoute('/team'))
      const answers = holdLeaving(router)
      router.back()
      await flushPromises()
      router.back()
      await flushPromises()
      answers[1]!(false)
      await flushPromises()
      expect(router.options.history.location).toBe(teamRoute('/team'))
      router.back()
      await flushPromises()
      answers[0]!(false) // as the logger does: a new question answers the one still open
      await flushPromises()
      expect(router.options.history.location).toBe(results)
      answers[2]!(leave)
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(page))
      await flushPromises()
      expect(router.options.history.location).toBe(page)
    },
  )

  it('names the page a Forward opens when it ends a Back still asking under the same page', async () => {
    stubApi((path) => (path.endsWith('/bootstrap') ? json(200, bootstrap) : undefined))
    const results = `/t/${TEAM_B}/results`
    const router = await routerAt(teamRoute('/team'))
    router.options.history.push(results)
    await router.push(teamRoute('/team?again'))
    const answers = holdLeaving(router)
    router.back()
    await flushPromises()
    router.back()
    await flushPromises()
    answers[1]?.(true)
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(teamRoute('/team')))
    router.go(1)
    await flushPromises()
    answers[0]!(false)
    await flushPromises()
    expect(router.options.history.location).toBe(results)
    answers.at(-1)!(true)
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(results))
    expect(router.options.history.location).toBe(results)
  })

  it.each([
    ['a public page', '/privacy'],
    ['another page of the same team', teamRoute('/decks')],
  ])(
    'undoes a refused Back after a page left for %s never answered one to the same address',
    async (_what, next) => {
      stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
      const router = await routerAt(teamRoute('/results'))
      await router.push(teamRoute('/team'))
      const answers = holdLeaving(router)
      router.back()
      await flushPromises()
      void router.push(next)
      await flushPromises()
      answers[1]!(true)
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(next))
      router.options.history.replace(teamRoute('/results'))
      await router.push(teamRoute('/team'))
      router.back()
      await flushPromises()
      answers[2]!(false)
      await flushPromises()
      expect(router.options.history.location).toBe(teamRoute('/team'))
    },
  )

  it('never asks the browser to move by 0, which reloads the page, when a click is refused', async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const history = createMemoryHistory()
    const go = vi.spyOn(history, 'go')
    const router = createAppRouter(history)
    installSessionGuards(router)
    await router.push(teamRoute('/team'))
    const answers = holdLeaving(router)
    void router.push(teamRoute('/results'))
    await flushPromises()
    answers[0]!(false)
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe(teamRoute('/team'))
    expect(go).not.toHaveBeenCalled()
  })

  it.each([
    ['jump back two entries', -2, '/privacy'],
    ['Forward', 1, teamRoute('/decks')],
  ])('puts the address back after a refused %s', async (_what, steps, target) => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt('/privacy')
    await router.push(teamRoute('/results'))
    await router.push(teamRoute('/team'))
    await router.push(teamRoute('/decks'))
    await router.push('/access-required') // an undo that moves too far would reach it
    router.go(-2)
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(teamRoute('/team')))
    const answers = holdLeaving(router)
    router.go(steps)
    await flushPromises()
    expect(router.options.history.location).toBe(target)
    answers[0]!(false)
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe(teamRoute('/team'))
    expect(router.options.history.location).toBe(teamRoute('/team'))
  })

  it('ends on the address two Backs share when the first is refused and the second accepted', async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt(teamRoute('/results'))
    router.options.history.push(teamRoute('/results'))
    await router.push(teamRoute('/team'))
    const answers = holdLeaving(router)
    router.back()
    await flushPromises()
    router.back()
    await flushPromises()
    answers[0]!(false)
    await flushPromises()
    answers[1]!(true)
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(teamRoute('/results')))
    await flushPromises()
    expect(router.options.history.location).toBe(teamRoute('/results'))
  })

  it('puts the address back when Back to an old address redirects to a page that fails to download', async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const router = await routerAt('/privacy')
    router.options.history.push('/decks')
    await router.push(teamRoute('/team'))
    await router.push('/access-required') // an undo that moves too far would reach it
    await goBackTo(router, teamRoute('/team'))
    downloadPage(router, 'decks', Promise.reject(new TypeError('offline')))
    router.back()
    await vi.waitFor(() => expect(console.error).toHaveBeenCalled())
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe(teamRoute('/team'))
    expect(router.options.history.location).toBe(teamRoute('/team'))
  })

  it('undoes a refused Back to a page that an earlier Back is still downloading', async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt('/privacy')
    router.options.history.push(teamRoute('/results'))
    await router.push(teamRoute('/team'))
    downloadPage(router, 'results', new Promise(() => undefined))
    const answers = holdLeaving(router)
    router.back()
    await flushPromises()
    answers[0]!(true)
    await flushPromises()
    void router.push('/privacy')
    await flushPromises()
    answers[1]!(false)
    await flushPromises()
    expect(router.options.history.location).toBe(teamRoute('/team'))
    router.back()
    await flushPromises()
    answers[2]!(false)
    await flushPromises()
    expect(router.options.history.location).toBe(teamRoute('/team'))
  })

  it('undoes a refused Back that replaced a click on the same page', async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt('/privacy')
    await router.push(teamRoute('/team'))
    const answers = holdLeaving(router)
    void router.push('/privacy')
    await flushPromises()
    router.back()
    await flushPromises()
    answers[0]!(true)
    await flushPromises()
    answers[1]!(false)
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe(teamRoute('/team'))
    expect(router.options.history.location).toBe(teamRoute('/team'))
  })

  it.each([
    ['fails to download', true],
    ['loads its team', false],
  ])(
    'leaves a Back that is still asking alone when an older one to the same page %s',
    async (_what, fails) => {
      stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const results = `/t/${TEAM_B}/results`
      const router = await routerAt('/privacy')
      router.options.history.push(results)
      await router.push('/access-required')
      let failDownload!: (error: Error) => void
      const download = new Promise((_resolve, reject) => (failDownload = reject))
      if (fails) downloadPage(router, 'results', download)
      const team = holdRequests((url) => url.includes(TEAM_B))
      router.back()
      await flushPromises()
      if (!fails) await team.asked()
      await router.push(teamRoute('/team'))
      const answers = holdLeaving(router)
      router.back()
      await flushPromises()
      if (fails) failDownload(new TypeError('offline'))
      else team.answer(json(200, bootstrap))
      await flushPromises()
      expect(router.options.history.location).toBe(results)
      answers[0]!(false)
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe(teamRoute('/team'))
      expect(router.options.history.location).toBe(teamRoute('/team'))
    },
  )

  it.each([
    ['refused', true],
    ['failed to download', false],
  ])(
    'undoes each Back once when a second Back is refused after the first was %s',
    async (_w, ask) => {
      stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const router = await routerAt('/access-required')
      router.options.history.push(teamRoute('/results'))
      await router.push(teamRoute('/team'))
      await router.push('/privacy')
      await goBackTo(router, teamRoute('/team'))
      let failDownload!: (error: Error) => void
      downloadPage(router, 'results', new Promise((_resolve, reject) => (failDownload = reject)))
      const answers = holdLeaving(router)
      router.back()
      await flushPromises()
      if (!ask) answers[0]!(true)
      await flushPromises()
      router.back()
      await flushPromises()
      if (ask) answers[0]!(false)
      else failDownload(new TypeError('offline'))
      await flushPromises()
      answers[1]!(false)
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe(teamRoute('/team'))
      expect(router.options.history.location).toBe(teamRoute('/team'))
    },
  )

  it('undoes Back once when a click on the same page replaces it and its download fails', async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const router = await routerAt('/access-required')
    router.options.history.push(teamRoute('/results'))
    await router.push(teamRoute('/team'))
    await router.push('/privacy')
    await goBackTo(router, teamRoute('/team'))
    let failDownload!: (error: Error) => void
    downloadPage(router, 'results', new Promise((_resolve, reject) => (failDownload = reject)))
    router.back()
    await flushPromises()
    const click = router.push(teamRoute('/results')).catch(() => undefined)
    await flushPromises()
    failDownload(new TypeError('offline'))
    await click
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe(teamRoute('/team'))
    expect(router.options.history.location).toBe(teamRoute('/team'))
  })

  it('undoes Back when a leave prompt refuses a click on the page it was opening', async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt('/access-required')
    router.options.history.push(teamRoute('/results'))
    await router.push(teamRoute('/team'))
    downloadPage(router, 'results', new Promise(() => {}))
    router.back()
    await flushPromises()
    router.currentRoute.value.matched.at(-1)!.leaveGuards.add(() => false)
    await router.push(teamRoute('/results'))
    await flushPromises()
    expect(router.options.history.location).toBe(teamRoute('/team'))
  })

  /** On Results, then Decks, then a slow switch to team B left with Back; both teams still load. */
  async function leaveSlowSwitch() {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt(teamRoute('/results'))
    await router.push(teamRoute('/decks'))
    const answers = new Map<string, (res: Response) => void>()
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => new Promise<Response>((r) => answers.set(url, r))),
    )
    const bootstrapOf = (teamId: string) => `/api/v1/teams/${teamId}/bootstrap`
    void router.push(`/t/${TEAM_B}/decks`)
    await vi.waitFor(() => expect(answers.has(bootstrapOf(TEAM_B))).toBe(true))
    router.back()
    await vi.waitFor(() => expect(answers.has(bootstrapOf(TEST_TEAM_ID))).toBe(true))
    return {
      router,
      async slowAnswers401() {
        answers.get(bootstrapOf(TEAM_B))!(apiError(401, 'unauthenticated'))
        await new Promise((r) => setTimeout(r, 0))
      },
      async firstTeamReloads() {
        answers.get(bootstrapOf(TEST_TEAM_ID))!(json(200, bootstrap))
        await vi.waitFor(() => expect(useSession().status.value).toBe('ready'))
      },
    }
  }

  function expectFirstTeam(router: Awaited<ReturnType<typeof routerAt>>) {
    expect(router.currentRoute.value.fullPath).toBe(teamRoute('/results'))
    expect(useSession().status.value).toBe('ready')
    expect(useSession().bootstrap.value).not.toBeNull()
    expect(sessionTeam()).toBe(TEST_TEAM_ID)
  }

  it('stays on the first team when a slow switch left with Back gets a 401 while that team reloads', async () => {
    const { router, slowAnswers401, firstTeamReloads } = await leaveSlowSwitch()
    const cleared = vi.fn()
    onClearPrivateState(cleared)
    await slowAnswers401()
    await firstTeamReloads()
    expectFirstTeam(router)
    expect(cleared).not.toHaveBeenCalled()
  })

  it('stays on the first team when a slow switch left with Back gets a 401 after that team reloaded', async () => {
    const { router, slowAnswers401, firstTeamReloads } = await leaveSlowSwitch()
    await firstTeamReloads()
    const cleared = vi.fn()
    onClearPrivateState(cleared)
    await slowAnswers401()
    expectFirstTeam(router)
    expect(cleared).not.toHaveBeenCalled()
  })

  it('goes to sign-in on the next request when the sign-in was gone after all', async () => {
    const { router, slowAnswers401, firstTeamReloads } = await leaveSlowSwitch()
    await firstTeamReloads()
    await slowAnswers401()
    expectFirstTeam(router)

    const cleared = vi.fn()
    onClearPrivateState(cleared)
    stubApi(() => apiError(401, 'unauthenticated'))
    await expect(apiRequest(teamPath('/decks'), { schema: z.unknown() })).rejects.toThrow()
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'))
    expect(cleared).toHaveBeenCalledOnce()
    expect(useSession().bootstrap.value).toBeNull()
  })

  it('opens the Log when a switch from Seasons to a team without it only loads on Try again', async () => {
    let down = true
    stubApi((path, url) => {
      if (path !== '/bootstrap') return undefined
      if (!url.includes(TEAM_B)) return json(200, buildBootstrap({ flags: { seasons: true } }))
      return down ? undefined : json(200, bootstrap)
    })
    const router = await routerAt(teamRoute('/seasons'))
    await router.push(`/t/${TEAM_B}/seasons`)
    expect(useSession().status.value).toBe('failed')
    down = false
    leaveFailedState()
    const { path, query, hash } = router.currentRoute.value
    await router.replace({ path, query, hash, force: true }) // as App does
    expect(router.currentRoute.value.path).toBe(`/t/${TEAM_B}`)
  })

  it('still says "Page not found" at a Seasons address opened from elsewhere with Seasons off', async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt(teamRoute('/results'))
    await router.push(`/t/${TEAM_B}/seasons`)
    expect(router.currentRoute.value.name).toBe('team-not-found')
  })

  async function openLogWithBackNotYetUndone(end: 'refused' | 'failed' = 'refused') {
    const fetch = stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const history = createMemoryHistory()
    const go = history.go.bind(history)
    // Like a browser, which runs the undo later.
    history.go = (steps, trigger = true) => void (trigger && go(steps))
    const router = createAppRouter(history)
    installSessionGuards(router)
    await router.push('/privacy')
    await router.push(teamRoute())
    if (end === 'refused') router.beforeEach((to) => to.name !== 'privacy')
    else downloadPage(router, 'privacy', Promise.reject(new TypeError('offline')))
    router.back()
    await flushPromises()
    return { fetch, router }
  }

  it.each([
    ['says so once a failed Back is undone', null, '/privacy'],
    [
      'says nothing about a failed Back when a page is tapped before it is undone',
      '/results',
      null,
    ],
  ])('%s', async (_what, tapped, failed) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { router } = await openLogWithBackNotYetUndone('failed')
    expect(failedPage.value).toBeNull()
    // Opens before the message is due, even when no earlier test has loaded the page's code.
    downloadPage(router, 'results', Promise.resolve({ render: () => null }))
    const opened = tapped && router.push(teamRoute(tapped))
    window.dispatchEvent(new Event('popstate'))
    await opened
    await new Promise((resolve) => setTimeout(resolve))
    expect(router.currentRoute.value.fullPath).toBe(teamRoute(tapped ?? ''))
    expect(failedPage.value?.address ?? null).toBe(failed)
  })

  it('opens the next page as soon as a refused Back is undone, not after a time limit (#845)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    onTestFinished(() => void vi.useRealTimers())
    const { router } = await openLogWithBackNotYetUndone()
    void router.push('/access-required')
    await vi.dynamicImportSettled()
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('logger')
    window.dispatchEvent(new Event('popstate'))
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('access-required')
  })

  it('loads nothing for a team left again while a refused Back was still being undone (#843)', async () => {
    const { fetch, router } = await openLogWithBackNotYetUndone()
    const toTeamB = router.push(`/t/${TEAM_B}`)
    await flushPromises()
    const away = router.push('/access-required')
    window.dispatchEvent(new Event('popstate'))
    await Promise.all([toTeamB, away])
    expect(router.currentRoute.value.name).toBe('access-required')
    expect(fetch.mock.calls.filter(([url]) => url.includes(TEAM_B))).toEqual([])
  })

  it('drops a bootstrap from the old team that answers after the switch', async () => {
    const answers = new Map<string, (res: Response) => void>()
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => new Promise<Response>((r) => answers.set(url, r))),
    )
    const old = loadSession(TEST_TEAM_ID)
    const fresh = loadSession(TEAM_B)
    // The new team answers first, so only the generation check keeps the old answer out.
    answers.get(`/api/v1/teams/${TEAM_B}/bootstrap`)!(
      json(200, buildBootstrap({ team: { name: 'Team B' } })),
    )
    await fresh
    answers.get(`/api/v1/teams/${TEST_TEAM_ID}/bootstrap`)!(
      json(200, buildBootstrap({ team: { name: 'Old team' } })),
    )
    await old
    expect(useSession().bootstrap.value?.team.name).toBe('Team B')
  })

  it('waits for a write in flight before switching', async () => {
    let answerWrite!: (res: Response) => void
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt(teamRoute())
    const base = vi.mocked(fetch)
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) =>
        init?.method === 'POST' ? new Promise<Response>((r) => (answerWrite = r)) : base(url, init),
      ),
    )
    const write = apiRequest('/matches', { method: 'POST', body: {}, schema: z.unknown() })
    const cleared = vi.fn()
    onClearTeamState(cleared)

    const switching = router.push(`/t/${TEAM_B}`)
    await new Promise((r) => setTimeout(r, 0))
    expect(router.currentRoute.value.params.teamId).toBe(TEST_TEAM_ID)
    expect(cleared).not.toHaveBeenCalled()

    answerWrite(json(201, {}))
    await write
    await switching
    expect(router.currentRoute.value.params.teamId).toBe(TEAM_B)
    expect(cleared).toHaveBeenCalledOnce()
  })

  // Every way to move: links push, "Try again" replaces, and the phone's Back goes through history.
  it.each(['push', 'replace', 'back'] as const)(
    'changes nothing when a switch waiting on a write is superseded by a move back (%s)',
    async (how) => {
      let answerWrite!: (res: Response) => void
      stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
      const router = await routerAt(teamRoute())
      await router.push(teamRoute('/results'))
      const base = vi.mocked(fetch)
      vi.stubGlobal(
        'fetch',
        vi.fn((url: string, init?: RequestInit) =>
          init?.method === 'POST'
            ? new Promise<Response>((r) => (answerWrite = r))
            : base(url, init),
        ),
      )
      const write = apiRequest('/matches', { method: 'POST', body: {}, schema: z.unknown() })
      const cleared = vi.fn()
      onClearTeamState(cleared)

      const toB = router.push(`/t/${TEAM_B}`)
      await new Promise((r) => setTimeout(r, 0))
      if (how === 'back') router.back()
      else await router[how](teamRoute())
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(teamRoute()))
      answerWrite(json(201, {}))
      await write
      await toB
      await new Promise((r) => setTimeout(r, 0))

      expect(router.currentRoute.value.fullPath).toBe(teamRoute())
      expect(sessionTeam()).toBe(TEST_TEAM_ID)
      expect(useSession().status.value).toBe('ready')
      expect(useSession().bootstrap.value).not.toBeNull()
      expect(cleared).not.toHaveBeenCalled()
      expect(localStorage.getItem(LAST_TEAM_KEY)).toBe(TEST_TEAM_ID)
      expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).not.toContain(
        `/api/v1/teams/${TEAM_B}/bootstrap`,
      )
    },
  )

  it('changes nothing when the move back is still held in a leave guard', async () => {
    let answerWrite!: (res: Response) => void
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt(teamRoute())
    const base = vi.mocked(fetch)
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) =>
        init?.method === 'POST' ? new Promise<Response>((r) => (answerWrite = r)) : base(url, init),
      ),
    )
    const write = apiRequest('/matches', { method: 'POST', body: {}, schema: z.unknown() })
    const cleared = vi.fn()
    onClearTeamState(cleared)

    const toB = router.push(`/t/${TEAM_B}`)
    await new Promise((r) => setTimeout(r, 0))
    // As a page asking before it is left: the move back waits there, before any global guard.
    let leave!: (ok: boolean) => void
    router.currentRoute.value.matched
      .at(-1)!
      .leaveGuards.add(() => new Promise<boolean>((r) => (leave = r)))
    const back = router.push(teamRoute('/results'))
    await new Promise((r) => setTimeout(r, 0))
    answerWrite(json(201, {}))
    await write
    await toB
    expect(sessionTeam()).toBe(TEST_TEAM_ID)
    expect(cleared).not.toHaveBeenCalled()

    leave(true)
    await back
    expect(router.currentRoute.value.fullPath).toBe(teamRoute('/results'))
    expect(useSession().bootstrap.value).not.toBeNull()
  })
})

describe('after sign-out', () => {
  it('sends Back to a private page to login, not the cached first load', async () => {
    let signedIn = true
    const fetch = stubApi(() =>
      signedIn ? json(200, bootstrap) : apiError(401, 'unauthenticated'),
    )
    vi.spyOn(authClient, 'signOut').mockImplementation(async () => {
      signedIn = false
    })
    const router = await routerAt(teamRoute('/results'))

    await signOut()
    await router.push(teamRoute('/decks'))
    expect(router.currentRoute.value.name).toBe('login')
    expect(fetch).toHaveBeenCalledTimes(2) // asked the server again
  })

  it('ignores a bootstrap that answers after private state was cleared', async () => {
    let answer!: (res: Response) => void
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((r) => (answer = r))),
    )
    const pending = loadSession(TEST_TEAM_ID)

    clearPrivateState('unauthenticated')
    answer(json(200, bootstrap))
    await pending

    expect(useSession().status.value).toBe('unauthenticated')
    expect(useSession().bootstrap.value).toBeNull()
  })

  it('lets a newer load decide when an old one answers late', async () => {
    const answers: ((res: Response) => void)[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((r) => answers.push(r))),
    )
    const old = loadSession(TEST_TEAM_ID)
    clearPrivateState('unauthenticated')
    const fresh = loadSession(TEST_TEAM_ID)

    answers[0]!(apiError(500, 'internal')) // the stale one fails late
    answers[1]!(json(200, bootstrap))

    expect(await old).toBe('ready')
    expect(await fresh).toBe('ready')
    expect(useSession().status.value).toBe('ready')
  })

  it('sends a signed-in member away from login to the return path', async () => {
    stubApi(() => json(200, bootstrap))
    const router = await routerAt(teamRoute())
    await router.push(`/login?next=${teamRoute('/results')}`)
    expect(router.currentRoute.value.path).toBe(teamRoute('/results'))
  })
})

describe('Try again', () => {
  it('goes to sign-in with the full address, forgetting this browser, when the team answers 401', async () => {
    const asked = teamRoute('/results?view=team#main')
    stubApi(() => apiError(500, 'internal'))
    const { router, tryAgain } = await appAt(asked)
    for (const key of REMEMBERED) localStorage.setItem(key, 'x')

    stubApi(() => apiError(401, 'unauthenticated'))
    await tryAgain()!.trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'))
    expect(router.currentRoute.value.query.next).toBe(asked)
    expect(remembered()).toEqual([])
  })

  it('remembers a team that failed to load only once Try again loads it', async () => {
    const loaded = (path: string) => (path === '/bootstrap' ? json(200, bootstrap) : undefined)
    stubApi((path, url) => (url.includes(TEAM_B) ? apiError(500, 'internal') : loaded(path)))
    const { router, tryAgain } = await appAt(teamRoute())
    await router.push(`/t/${TEAM_B}`)
    await flushPromises()
    expect(localStorage.getItem(LAST_TEAM_KEY)).toBe(TEST_TEAM_ID)

    stubApi(loaded)
    await tryAgain()!.trigger('click')
    await vi.waitFor(() => expect(useSession().status.value).toBe('ready'))
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe(`/t/${TEAM_B}`)
    expect(localStorage.getItem(LAST_TEAM_KEY)).toBe(TEAM_B)
  })

  it('stays after a landing at / fails twice, then opens the team', async () => {
    let up = false
    const fetch = stubApi((path) => {
      if (!up) return apiError(500, 'internal')
      return path === '/bootstrap' ? json(200, bootstrap) : undefined
    })
    const { router, tryAgain } = await appAt('/')
    await tryAgain()!.trigger('click')
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(router.currentRoute.value.fullPath).toBe('/')

    up = true
    await tryAgain()!.trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(teamRoute()))
    expect(useSession().status.value).toBe('ready')
    expect(tryAgain()).toBeUndefined()
  })
})

describe('losing the session later', () => {
  it.each([
    ['has answered', false],
    ['is still being asked again', true],
  ])(
    'goes to sign-in though a click that fails to download replaces it, when the team %s',
    async (_what, pending) => {
      stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
      const router = await routerAt(teamRoute('/team'))
      if (pending) {
        await refreshSession()
        const own = holdRequests((url) => url.endsWith('/bootstrap'))
        void router.push(teamRoute('/decks'))
        await own.asked()
      }
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      downloadPage(router, 'admin-archetypes', Promise.reject(new TypeError('offline')))
      const { push } = router
      vi.spyOn(router, 'push').mockImplementationOnce((to) => {
        void push(to) // the way to sign-in, replaced at once by the click
        return push(teamRoute('/admin/archetypes')).catch(() => undefined)
      })
      await requestGets401()
      await expectSignInFor(router, teamRoute('/team'))
    },
  )

  it.each([
    ['the current team', () => teamPath('/decks')],
    ['no team', () => '/teams'],
  ])('a 401 for %s clears private state and routes to login', async (_what, path) => {
    let failNext = false
    stubApi(() => (failNext ? apiError(401, 'unauthenticated') : json(200, bootstrap)))
    const router = await routerAt(teamRoute('/results'))
    const cleared = vi.fn()
    onClearPrivateState(cleared)

    failNext = true
    await expect(apiRequest(path(), { schema: z.unknown() })).rejects.toMatchObject({
      code: 'unauthenticated',
    })
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'))
    expect(router.currentRoute.value.query.next).toBe(teamRoute('/results'))

    expect(cleared).toHaveBeenCalledOnce()
    expect(useSession().bootstrap.value).toBeNull()
    expect(useSession().status.value).toBe('unauthenticated')

    await router.push(teamRoute('/results')) // Back, or any link to a private page
    expect(router.currentRoute.value.name).toBe('login')
  })

  const button = (name: RegExp) =>
    [...document.querySelectorAll('button')].find((b) => name.test(b.textContent.trim()))!
  const press = (name: RegExp) => () => vi.waitFor(() => button(name).click())
  const UNSAVED: [string, string, (() => Promise<void>)[], string][] = [
    ['match on the logger', '', [press(/^Win/)], 'Leave without saving this match?'],
    ['edit of a match', '/matches/x1', [press(/^Edit/), press(/^Win/)], 'Discard your changes?'],
  ]
  /** The page at `path` after `steps`; `confirm` answers its question. */
  async function openDraft(path: string, steps: (() => Promise<void>)[]) {
    const match = buildListedMatch({ games: ['W'] })
    const { viewer } = bootstrap
    const deck = {
      ...match.deck,
      format: match.format,
      archetype: match.ownArchetype,
      owner: { membershipId: viewer.membershipId, displayName: viewer.displayName },
      archivedAt: null,
      hasMatches: true,
      version: 1,
    }
    const fetch = stubApi((url) => {
      if (url === '/bootstrap')
        return json(200, buildBootstrap({ decks: [deck], rememberedDeckId: deck.id }))
      if (url === '/api/auth/sign-out') return json(200, { success: true })
      return url === '/matches/x1' ? json(200, match) : undefined
    })
    const confirm = vi.fn(() => false)
    vi.stubGlobal('confirm', confirm)
    const { router } = await appAt(teamRoute() + path)
    for (const step of steps) {
      await step()
      await flushPromises()
    }
    return {
      router,
      confirm,
      signOuts: () => fetch.mock.calls.filter(([url]) => url === '/api/auth/sign-out').length,
      async pressSignOut() {
        await press(/^Sign out$/)()
        await flushPromises()
      },
    }
  }

  it.each(UNSAVED)('Sign out asks about an unsaved %s first (#837)', async (...row) => {
    const [, path, steps, question] = row
    const { router, confirm, signOuts, pressSignOut } = await openDraft(path, steps)
    const main = document.getElementById('main')!
    const games = () => main.querySelector('[aria-label="Games entered"]')!.textContent
    const entered = games()
    expect(entered).toContain('W')

    ;(document.activeElement as HTMLElement).blur() // Safari doesn't focus a tapped button
    await pressSignOut()
    expect(confirm).toHaveBeenCalledExactlyOnceWith(question)
    expect(signOuts()).toBe(0)
    expect(router.currentRoute.value.fullPath).toBe(teamRoute() + path)
    expect(useSession().status.value).toBe('ready')
    expect(games()).toBe(entered)
    expect(document.activeElement).toBe(main)

    confirm.mockClear().mockReturnValue(true)
    await pressSignOut()
    expect(confirm).toHaveBeenCalledOnce()
    expect(signOuts()).toBe(1)
    expect(router.currentRoute.value.fullPath).toBe('/login')
  })

  it.each(UNSAVED)('Sign out keeps focus when an unsaved %s is kept (#848)', async (...row) => {
    const [, path, steps, question] = row
    const { confirm, signOuts, pressSignOut } = await openDraft(path, steps)
    const signOut = button(/^Sign out$/)
    signOut.focus()
    expect(document.activeElement).toBe(signOut)

    await pressSignOut()
    expect(confirm).toHaveBeenCalledExactlyOnceWith(question)
    expect(signOuts()).toBe(0)
    expect(document.activeElement).toBe(signOut)
  })

  it.each(UNSAVED)(
    'Sign out asks once about an unsaved %s when it is slow and fails (#837)',
    async (...row) => {
      const [, path, steps] = row
      const { router, confirm, pressSignOut } = await openDraft(path, steps)
      confirm.mockReturnValue(true)
      let sent = 0
      const signOut = holdRequests((url) => url === '/api/auth/sign-out' && ++sent > 0)
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      onTestFinished(() => void vi.useRealTimers())
      await pressSignOut()
      await pressSignOut()
      vi.advanceTimersByTime(SIGN_OUT_QUIET_MS)
      await flushPromises()
      expect(document.querySelector('h1')!.textContent).toBe('Signing out…')
      signOut.answer(json(500, {}))
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/login?signout=failed')
      expect(confirm).toHaveBeenCalledOnce()
      expect(sent).toBe(1)
    },
  )

  it.each(UNSAVED)('Sign out asks nothing without an unsaved %s (#837)', async (...row) => {
    const [, path, steps] = row
    const { router, confirm, signOuts, pressSignOut } = await openDraft(path, steps.slice(0, -1))
    await pressSignOut()
    expect(confirm).not.toHaveBeenCalled()
    expect(signOuts()).toBe(1)
    expect(router.currentRoute.value.fullPath).toBe('/login')
  })

  it('Sign out asks nothing on another page after an unsaved match was left (#837)', async () => {
    const [, path, steps] = UNSAVED[0]!
    const { router, confirm, signOuts, pressSignOut } = await openDraft(path, steps)
    confirm.mockReturnValue(true)
    await router.push(teamRoute('/decks'))
    await flushPromises()
    confirm.mockClear()
    await pressSignOut()
    expect(confirm).not.toHaveBeenCalled()
    expect(signOuts()).toBe(1)
  })

  it.each(UNSAVED)('goes to sign-in without asking about an unsaved %s', async (...row) => {
    const [, path, steps] = row
    const { router, confirm } = await openDraft(path, steps)
    await router.push('/privacy')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe(teamRoute() + path) // it is unsaved
    confirm.mockClear()

    for (const key of REMEMBERED) localStorage.setItem(key, 'x')
    stubApi(() => apiError(401, 'unauthenticated'))
    await apiRequest(teamPath('/decks'), { schema: z.unknown() }).catch(() => undefined)
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('login')
    expect(router.currentRoute.value.query.next).toBe(teamRoute() + path)
    expect(confirm).not.toHaveBeenCalled()
    expect(remembered()).toEqual([])
  })

  it('ignores a lost-access answer for the team before a switch', async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    await routerAt(`/t/${TEAM_B}/results`)
    reportAuthFailure('access_removed', TEST_TEAM_ID) // a late read from the old team
    expect(useSession().status.value).toBe('ready')
    reportAuthFailure('access_removed', TEAM_B)
    expect(useSession().status.value).toBe('team-removed')
  })

  it('a 403 access_removed clears the team and shows its access-removed page in place', async () => {
    let failNext = false
    stubApi((path) =>
      path === '/teams'
        ? undefined
        : failNext
          ? apiError(403, 'access_removed')
          : json(200, bootstrap),
    )
    const router = await routerAt(teamRoute('/results'))
    const clearedTeam = vi.fn()
    const clearedPrivate = vi.fn()
    onClearTeamState(clearedTeam)
    onClearPrivateState(clearedPrivate)

    failNext = true
    await expect(apiRequest('/decks', { schema: z.unknown() })).rejects.toMatchObject({
      code: 'access_removed',
    })
    expect(clearedTeam).toHaveBeenCalledOnce()
    expect(clearedPrivate).not.toHaveBeenCalled() // still signed in, other teams stay usable
    expect(useSession().bootstrap.value).toBeNull()
    expect(useSession().status.value).toBe('team-removed')
    expect(router.currentRoute.value.name).toBe('results')

    await router.push(teamRoute('/decks')) // any link inside the team asks the server again
    expect(useSession().status.value).toBe('team-removed')
  })
})

describe('refreshing the session', () => {
  it.each([
    ['clicked', (router: Router, to: string) => router.push(to)],
    ['gone Back to', (router: Router) => router.back()],
  ])('returns to the page %s when the sign-in has ended by then', async (_how, go) => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const asked = teamRoute('/results?view=team#main')
    const router = await routerAt(asked)
    await router.push(teamRoute('/decks'))
    await refreshSession()
    for (const key of REMEMBERED) localStorage.setItem(key, 'x')

    stubApi(() => apiError(401, 'unauthenticated'))
    void go(router, asked)
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'))
    expect(router.currentRoute.value.query.next).toBe(asked)
    expect(remembered()).toEqual([])
  })

  it('returns to the public page the viewer went to instead of a slow team page', async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt(teamRoute('/decks'))
    await refreshSession()
    let answer!: (res: Response) => void
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))),
    )
    const slow = router.push(teamRoute('/results'))
    await vi.waitFor(() => expect(answer).toBeDefined())
    await router.push('/privacy')
    answer(apiError(401, 'unauthenticated'))
    await slow
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'))
    expect(router.currentRoute.value.query.next).toBe('/privacy')
  })

  it('returns to the team that was clicked when a write the switch waits for gets a 401', async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt(teamRoute('/decks'))
    let answer!: (res: Response) => void
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))),
    )
    const write = apiRequest(teamPath('/decks'), { method: 'POST', schema: z.unknown() })
    const clicked = `/t/${TEAM_B}/results`
    const move = router.push(clicked)
    await vi.dynamicImportSettled() // past the page's download, to the wait for the write
    answer(apiError(401, 'unauthenticated'))
    await expect(write).rejects.toMatchObject({ code: 'unauthenticated' })
    await move
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'))
    expect(router.currentRoute.value.query.next).toBe(clicked)
  })

  it.each([
    ['clicked', (router: Router, to: string) => router.push(to)],
    ['gone Back to', (router: Router) => router.back()],
  ])('returns to the page %s when a 401 arrives while its code downloads', async (_how, go) => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const asked = teamRoute('/results?view=team#main')
    const router = await routerAt('/privacy')
    router.options.history.replace(asked)
    await router.push(teamRoute('/decks'))
    downloadPage(router, 'results', new Promise(() => {}))
    void go(router, asked)
    await flushPromises()
    await requestGets401()
    await expectSignInFor(router, asked)
  })

  it.each([
    ['a leave prompt', 'leaveGuards', '/results'],
    ["the page's own prompt", 'updateGuards', '/decks?new=1'],
  ] as const)('returns to the page on screen after %s kept it', async (_what, guards, to) => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt(teamRoute('/decks'))
    const page = router.currentRoute.value.matched.at(-1)!
    const stay = () => false
    page[guards].add(stay)
    await router.push(teamRoute(to))
    page[guards].delete(stay)
    await requestGets401()
    await expectSignInFor(router, teamRoute('/decks'))
  })

  it("returns to the page on screen after another page's download failed, and logs why", async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt(teamRoute('/decks'))
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const failure = new TypeError('Failed to fetch dynamically imported module')
    downloadPage(router, 'results', Promise.reject(failure))
    await expect(router.push(teamRoute('/results'))).rejects.toBe(failure)
    expect(log).toHaveBeenCalledExactlyOnceWith(failure)
    await requestGets401()
    await expectSignInFor(router, teamRoute('/decks'))
  })

  it('returns to the page on screen after a click on it replaced a Back still downloading', async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt('/privacy')
    router.options.history.replace(teamRoute('/results'))
    await router.push(teamRoute('/team'))
    downloadPage(router, 'results', new Promise(() => {}))
    router.back()
    await flushPromises()
    await router.push(teamRoute('/team'))
    await requestGets401()
    await expectSignInFor(router, teamRoute('/team'))
  })

  it('returns to the page on screen after the page an old address led to failed to download', async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt(teamRoute('/decks'))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const failure = new TypeError('offline')
    downloadPage(router, 'results', Promise.reject(failure))
    await expect(router.push('/results')).rejects.toBe(failure)
    await requestGets401()
    await expectSignInFor(router, teamRoute('/decks'))
  })

  it('returns to the page clicked last when an older click fails to download after another page opened', async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const router = await routerAt(teamRoute())
    let failDownload!: (error: Error) => void
    downloadPage(router, 'results', new Promise((_resolve, reject) => (failDownload = reject)))
    const older = router.push(teamRoute('/results')).catch(() => undefined)
    await flushPromises()
    await router.push(teamRoute('/decks'))
    downloadPage(router, 'team', new Promise(() => {}))
    void router.push(teamRoute('/team'))
    await flushPromises()
    failDownload(new TypeError('offline'))
    await older
    await requestGets401()
    await expectSignInFor(router, teamRoute('/team'))
  })

  it('returns to the page on screen after / led back to it', async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt(teamRoute())
    await router.push('/')
    await requestGets401()
    await expectSignInFor(router, teamRoute())
  })

  it('returns to the team page an old address led to when a 401 arrives while its code downloads', async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt(teamRoute())
    downloadPage(router, 'results', new Promise(() => {}))
    void router.push('/results?view=team')
    await flushPromises()
    await requestGets401()
    await expectSignInFor(router, teamRoute('/results?view=team'))
  })

  it('returns to the Log after a switch from Seasons was redirected there', async () => {
    stubApi((path, url) =>
      path === '/bootstrap'
        ? json(200, buildBootstrap({ flags: { seasons: !url.includes(TEAM_B) } }))
        : undefined,
    )
    const router = await routerAt(teamRoute('/seasons'))
    await router.push(`/t/${TEAM_B}/seasons`)
    await requestGets401()
    await expectSignInFor(router, `/t/${TEAM_B}`)
  })

  it('returns to the page on screen while a newer page change waits on a leave prompt', async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt(teamRoute('/decks'))
    downloadPage(router, 'results', new Promise(() => {}))
    void router.push(teamRoute('/results'))
    await flushPromises()
    const page = router.currentRoute.value.matched.at(-1)!
    const wait = () => new Promise<boolean>(() => {})
    page.leaveGuards.add(wait)
    void router.push(teamRoute('/team'))
    await flushPromises()
    page.leaveGuards.delete(wait) // a prompt lets the move to sign-in through
    await requestGets401()
    await expectSignInFor(router, teamRoute('/decks'))
  })

  it('leaves a team that is still loading to its own load, so a switch never sticks', async () => {
    resetSessionForTests()
    let answer: (response: Response) => void = () => undefined
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))),
    )
    const load = loadSession(TEAM_B)
    const answerLoad = answer
    const refresh = refreshSession()
    answerLoad(json(200, bootstrap))
    answer(json(200, bootstrap))
    await Promise.all([load, refresh])
    expect(useSession().status.value).toBe('ready')
    expect(fetch).toHaveBeenCalledOnce()
  })

  it("says the viewer is no longer on the team when that team's re-read is forbidden", async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    await routerAt(teamRoute('/results'))
    stubApi(() => apiError(403, 'forbidden'))
    await refreshSession()
    expect(useSession().status.value).toBe('team-removed')
    expect(document.title).toBe('No longer on this team · MagicTracking')
  })

  it('keeps the team switched to when the old one answers late that it is forbidden', async () => {
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    const router = await routerAt(teamRoute('/results'))
    let answer!: (res: Response) => void
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))),
    )
    const refresh = refreshSession()
    stubApi((path) => (path === '/bootstrap' ? json(200, bootstrap) : undefined))
    await router.push(`/t/${TEAM_B}/results`)
    answer(apiError(403, 'forbidden'))
    await refresh
    expect(useSession().status.value).toBe('ready')
    expect(sessionTeam()).toBe(TEAM_B)
  })
})

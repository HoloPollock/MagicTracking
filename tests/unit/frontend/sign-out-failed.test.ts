// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { z } from 'zod'
import { createMemoryHistory } from 'vue-router'
import App from '../../../src/App.vue'
import SigningOut from '../../../src/components/SigningOut.vue'
import SignOutFailed from '../../../src/components/SignOutFailed.vue'
import {
  resetSessionForTests,
  SIGN_OUT_QUIET_MS,
  useSession,
} from '../../../src/composables/useSession'
import { apiRequest } from '../../../src/lib/api'
import { createAppRouter } from '../../../src/router'
import { installSessionGuards } from '../../../src/router/guards'
import {
  bootstrapFixture,
  stallRequests,
  TEAM_API,
  TEST_TEAM_ID,
  teamRoute,
} from './session-fixture'
import { buildBootstrap } from '../../builders/bootstrap'
import { buildSeasonList } from '../../builders/seasons'
import { buildTeam, buildTeams } from '../../builders/teams'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const refused = (code: string) => () => json(403, { error: { code, message: 'x', requestId: 'r' } })
const FAILED = '/login?signout=failed'
const CONNECTION = 'Check your connection and try again.'
const BUSY = 'You’re going a bit fast. Wait a minute, then try again.'
const SERVER = 'Something went wrong on our side. Try again in a moment.'

type Answer = (init?: RequestInit) => Response | Promise<Response>
const offline: Answer = () => Promise.reject(new TypeError('Failed to fetch'))
const ok: Answer = () => json(200, { success: true })

/** The app at `path`, signed in; `signOut` answers each sign-out request. */
async function openApp(path: string, signOut: Answer, routes: Record<string, Answer> = {}) {
  const answers: Record<string, Answer> = {
    '/api/auth/sign-out': (init) => signOut(init),
    [`${TEAM_API}/bootstrap`]: () => json(200, bootstrapFixture),
    '/api/v1/teams': () => json(200, buildTeams({ teams: [buildTeam({ teamId: TEST_TEAM_ID })] })),
    ...routes,
  }
  const fetch = vi.fn(
    async (url: string, init?: RequestInit) =>
      answers[url]?.(init) ?? new Response(null, { status: 503 }),
  )
  vi.stubGlobal('fetch', fetch)
  const router = createAppRouter(createMemoryHistory())
  installSessionGuards(router)
  const wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body })
  await router.push(path)
  await flushPromises()
  const button = (text: string) => wrapper.findAll('button').find((b) => b.text() === text)!
  return {
    wrapper,
    router,
    button,
    alert: () => wrapper.get('[role="alert"]'),
    address: () => router.currentRoute.value.fullPath,
    requests: (path = '/api/auth/sign-out') =>
      fetch.mock.calls.filter(([url]) => url === path).length,
    async press(text: string) {
      await button(text).trigger('click')
      await flushPromises()
    },
  }
}

enableAutoUnmount(afterEach)
beforeEach(() => {
  resetSessionForTests()
  localStorage.clear()
  sessionStorage.clear()
})
afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const noTeam = { '/api/v1/teams': () => json(200, buildTeams({ teams: [] })) }
const places: [string, string, string, string, Record<string, Answer>][] = [
  ['the sidebar', teamRoute('/decks'), 'Decks', 'Sign out', {}],
  ['the no-team page', '/access-required', "You're not on a team yet", 'Sign out', noTeam],
  [
    'the page of a team they lost',
    teamRoute(),
    "You're no longer on this team",
    'Sign out',
    {
      [`${TEAM_API}/bootstrap`]: refused('access_removed'),
      '/api/v1/teams': () => json(503, {}),
    },
  ],
  [
    'the invite page',
    '/join#token',
    'Join Team Thursday',
    'Not you? Sign out',
    {
      ...noTeam,
      '/api/v1/invites/preview': () => json(200, { status: 'valid', teamName: 'Team Thursday' }),
    },
  ],
]

describe("a sign-out that didn't finish (#810)", () => {
  it.each(places)(
    'says so, with only Try again, after signing out from %s',
    async (_, path, heading, name, routes) => {
      const app = await openApp(path, offline, routes)
      expect(app.wrapper.get('h1').text()).toBe(heading)
      await app.press(name)
      expect(app.address()).toBe(FAILED)
      expect(app.alert().text()).toContain("Sign-out didn't finish")
      expect(app.alert().text()).toContain('Try again before you leave.')
      expect(app.wrapper.findAll('button').map((b) => b.text())).toEqual(['Try again'])
      expect(app.wrapper.get('h2').text()).toBe('Sign out')
      for (const text of ['Log your matches', 'Always use the same one', 'New to the team?'])
        expect(app.wrapper.text()).not.toContain(text)
      expect(document.title).toBe("Sign-out didn't finish · MagicTracking")
      expect(document.activeElement?.id).toBe('main')
    },
  )

  it('counts an answer that never comes as failed once its time is up', async () => {
    const { silent, expire } = stallRequests(15_000)
    const app = await openApp(teamRoute('/decks'), silent)
    await app.press('Sign out')
    expect(app.address()).toBe(teamRoute('/decks'))
    expire()
    await flushPromises()
    expect(app.address()).toBe(FAILED)
  })

  it.each([401, 429, 500])('counts a %i answer as failed', async (status) => {
    const app = await openApp(teamRoute('/decks'), () => new Response(null, { status }))
    await app.press('Sign out')
    expect(app.address()).toBe(FAILED)
  })

  it('still forgets private data and the remembered items', async () => {
    const app = await openApp(teamRoute('/decks'), offline)
    const { membershipId } = bootstrapFixture.viewer
    localStorage.setItem(`mt:last-deck:${membershipId}`, 'd1')
    localStorage.setItem(`mt:last-details:${membershipId}`, '{}')
    expect(localStorage.getItem('mt:last-team')).toBe(TEST_TEAM_ID)
    await app.press('Sign out')
    expect(useSession().bootstrap.value).toBeNull()
    expect(localStorage).toHaveLength(0)
  })

  it.each<[string, Answer, string]>([
    ['no answer', offline, CONNECTION],
    ['too many tries', () => new Response('x', { status: 429 }), BUSY],
    ['a server problem', () => new Response('x', { status: 500 }), SERVER],
  ])('failing again says what to do about %s, in a new alert', async (_, signOut, text) => {
    const app = await openApp(FAILED, signOut)
    const first = app.alert().element
    app.button('Try again').element.focus()
    await app.press('Try again')
    expect(app.alert().text()).toContain("Sign-out still didn't finish")
    expect(app.alert().text()).toContain(`get into your account. ${text}`)
    const second = app.alert().element
    expect(second).not.toBe(first)
    expect(document.activeElement?.textContent).toBe('Try again')

    await app.press('Try again')
    expect(app.alert().element).not.toBe(second)
    expect(app.requests()).toBe(2)
  })

  it('inserts the alert after the page, so it is read on arrival', async () => {
    const wrapper = mount(SignOutFailed, {
      global: { plugins: [createAppRouter(createMemoryHistory())] },
    })
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    await nextTick()
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
  })

  it('sends one request for two presses of Sign out', async () => {
    const app = await openApp(teamRoute('/decks'), () => new Promise(() => {}))
    await app.press('Sign out')
    await app.press('Sign out')
    expect(app.requests()).toBe(1)
  })

  it('keeps the message and the focused button while trying, and sends one request', async () => {
    const app = await openApp(FAILED, () => new Promise(() => {}))
    const before = app.alert().element
    app.button('Try again').element.focus()
    await app.press('Try again')
    const busy = app.button('Signing out…')
    expect(busy.attributes()).toMatchObject({ 'aria-busy': 'true', 'aria-disabled': 'true' })
    expect(busy.attributes('disabled')).toBeUndefined()
    expect(document.activeElement).toBe(busy.element)
    expect(app.alert().element).toBe(before)
    await app.press('Signing out…')
    expect(app.requests()).toBe(1)
  })

  it('a try that works shows the ordinary sign-in page, and Back skips the message', async () => {
    let answer = offline
    const app = await openApp('/privacy', () => answer())
    await app.router.push(teamRoute('/decks'))
    await flushPromises()
    await app.press('Sign out')
    answer = ok
    app.button('Try again').element.focus()
    await app.press('Try again')
    expect(app.address()).toBe('/login')
    expect(app.wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(app.button('Continue with Google')).toBeDefined()
    expect(app.wrapper.text()).toContain('Always use the same one')
    expect(document.title).toBe('Sign in · MagicTracking')
    expect(document.activeElement?.id).toBe('main')

    app.router.go(-2)
    await flushPromises()
    expect(app.address()).toBe('/privacy')
  })

  it('a reload shows the first message again and leaves focus alone', async () => {
    const app = await openApp(FAILED, offline)
    expect(app.alert().text()).toContain('Try again before you leave.')
    expect(document.title).toBe("Sign-out didn't finish · MagicTracking")
    expect(document.activeElement).toBe(document.body)
    await app.router.push(`${FAILED}#main`) // the skip link
    await flushPromises()
    expect(document.title).toBe("Sign-out didn't finish · MagicTracking")
  })

  it.each<[string, Answer, string]>([
    ['fails', offline, FAILED],
    ['works', ok, '/login'],
  ])('a try that %s after they opened a team ends here, not on a stuck page', async (...row) => {
    const [, result, address] = row
    let finish!: () => void
    const held = new Promise<void>((resolve) => (finish = resolve))
    const app = await openApp(FAILED, () => held.then(() => result()))
    await app.press('Try again')
    await app.router.push(teamRoute('/decks'))
    await flushPromises()
    expect(app.address()).toBe(teamRoute('/decks'))
    finish()
    await flushPromises()
    expect(app.address()).toBe(address)
  })

  it('a try that fails while a team page is still loading keeps the message', async () => {
    const held = () => {
      let answer!: (res: Response) => void
      const response = new Promise<Response>((resolve) => (answer = resolve))
      return { response, answer }
    }
    const [signOut, team] = [held(), held()]
    const app = await openApp(FAILED, () => signOut.response, {
      [`${TEAM_API}/bootstrap`]: () => team.response,
    })
    await app.press('Try again')
    void app.router.push(teamRoute('/decks'))
    await flushPromises()
    signOut.answer(new Response(null, { status: 500 }))
    await flushPromises()
    team.answer(json(200, bootstrapFixture))
    await flushPromises()
    expect(app.address()).toBe(FAILED)
    expect(app.alert().text()).toContain("Sign-out still didn't finish")
    expect(app.button('Try again')).toBeDefined()
  })

  it('a try that fails after they went Back says so, and a later sign-out starts afresh', async () => {
    let fail!: () => void
    const held = new Promise<Response>((_, reject) => (fail = () => reject(new TypeError('x'))))
    const answers: Answer[] = [offline, () => held, offline]
    const app = await openApp(teamRoute('/decks'), () => answers.shift()!())
    await app.press('Sign out')
    await app.press('Try again')
    app.router.back()
    await flushPromises()
    expect(app.wrapper.get('h1').text()).toBe('Decks')

    app.wrapper.get<HTMLElement>('.mt-skip-link').element.focus()
    fail()
    await flushPromises()
    expect(app.address()).toBe(FAILED)
    expect(app.alert().text()).toContain("Sign-out still didn't finish")
    expect(app.alert().text()).toContain(CONNECTION)
    expect(document.activeElement?.id).toBe('main')

    await app.router.push(teamRoute('/decks'))
    await flushPromises()
    await app.press('Sign out')
    expect(app.address()).toBe(FAILED)
    expect(app.alert().text()).toContain('Try again before you leave.')
  })

  it('a try that fails after Back and Forward says so in a new alert, and leaves focus alone', async () => {
    let answer!: (res: Response) => void
    const held = new Promise<Response>((resolve) => (answer = resolve))
    const app = await openApp('/privacy', () => held)
    await app.router.push(FAILED)
    await flushPromises()
    await app.press('Try again')
    app.router.back()
    await flushPromises()
    expect(app.address()).toBe('/privacy')
    app.router.forward()
    await flushPromises()
    const first = app.alert()
    expect(first.text()).toContain('Try again before you leave.')

    app.button('Try again').element.focus()
    answer(json(500, {}))
    await flushPromises()
    expect(app.address()).toBe(FAILED)
    expect(app.alert().text()).toContain("Sign-out still didn't finish")
    expect(app.alert().text()).toContain(SERVER)
    expect(app.alert().element).not.toBe(first.element)
    expect(document.activeElement).toBe(app.button('Try again').element)
  })

  it('a try that fails while a season is unsaved opens without a question', async () => {
    let answer!: (res: Response) => void
    const held = new Promise<Response>((resolve) => (answer = resolve))
    const admin = buildBootstrap({ viewer: { role: 'admin' }, flags: { seasons: true } })
    const app = await openApp(FAILED, () => held, {
      [`${TEAM_API}/bootstrap`]: () => json(200, admin),
      [`${TEAM_API}/seasons`]: () => json(200, buildSeasonList()),
    })
    await app.press('Try again')
    await app.router.push(teamRoute('/seasons'))
    await vi.dynamicImportSettled()
    await flushPromises()
    await app.press('New season')
    await app.wrapper.get('#season-name').setValue('Spring')
    await app.router.push('/privacy')
    expect(app.address()).toBe(teamRoute('/seasons')) // it is unsaved
    await app.press('Keep editing')

    answer(json(500, {}))
    await flushPromises()
    expect(app.address()).toBe(FAILED)
    expect(app.alert().text()).toContain("Sign-out still didn't finish")
    expect(document.querySelector('dialog')).toBeNull()
  })

  it('a try that fails in place never moves focus', async () => {
    const app = await openApp(FAILED, offline)
    await app.press('Try again') // Safari doesn't focus a tapped button
    expect(app.alert().text()).toContain("Sign-out still didn't finish")
    expect(document.activeElement).toBe(document.body)
  })

  it('asks the server to sign out with a POST', async () => {
    const signOut = vi.fn(ok)
    const app = await openApp(teamRoute('/decks'), signOut)
    await app.press('Sign out')
    expect(signOut).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ method: 'POST' }))
  })

  it('a sign-out that works goes straight to the ordinary sign-in page', async () => {
    const app = await openApp(teamRoute('/decks'), ok)
    await app.press('Sign out')
    expect(app.address()).toBe('/login')
    expect(app.wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(app.wrapper.get('h2').text()).toBe('Sign in')
  })
})

describe('while signing out is under way (#827)', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
  afterEach(() => vi.useRealTimers())

  /** A sign-out the test answers when it wants to. */
  function held() {
    let answer!: (res: Response) => void
    const response = new Promise<Response>((resolve) => (answer = resolve))
    return {
      signOut: () => response,
      async answer(status: number) {
        answer(json(status, {}))
        await flushPromises()
      },
    }
  }
  async function wait(ms: number) {
    vi.advanceTimersByTime(ms)
    await flushPromises()
  }
  type OpenApp = Awaited<ReturnType<typeof openApp>>
  function expectWaiting({ wrapper }: OpenApp) {
    expect(wrapper.get('#main').text()).toBe(
      'MagicTrackingSigning out…Keep this page open until it finishes.',
    )
    expect(wrapper.get('h1').text()).toBe('Signing out…')
    expect(wrapper.findAll('button')).toEqual([])
    expect(document.title).toBe('Signing out… · MagicTracking')
  }

  describe.each(places)('from %s', (from, path, heading, name, routes) => {
    async function press() {
      const request = held()
      const app = await openApp(path, request.signOut, routes)
      const address = app.address()
      app.button(name).element.focus()
      await app.press(name)
      return { app, address, request }
    }

    it('changes nothing for 0.4 seconds, then hides the page until the answer', async () => {
      const { app, address } = await press()
      await wait(SIGN_OUT_QUIET_MS - 1)
      expect(app.wrapper.get('h1').text()).toBe(heading)
      expect(document.activeElement?.textContent.trim()).toBe(name)
      expect(app.wrapper.text()).not.toContain('Signing out…')

      await wait(1)
      expectWaiting(app)
      expect(document.activeElement?.id).toBe('main')
      expect(app.address()).toBe(address)
      expect(localStorage).toHaveLength(0)
      expect(useSession().bootstrap.value).toBeNull()
    })

    it.each(['quick', 'slow'])('opens the signed-out page after a %s answer', async (speed) => {
      const { app, address, request } = await press()
      if (speed === 'slow') await wait(SIGN_OUT_QUIET_MS)
      const teamReads = app.requests('/api/v1/teams')
      await request.answer(200)
      await wait(SIGN_OUT_QUIET_MS)
      expect(app.button('Continue with Google')).toBeDefined()
      expect(app.wrapper.find('[role="status"]').exists()).toBe(false)
      if (from === 'the invite page') {
        expect(app.address()).toBe(address)
        expect(document.title).toBe('Join Team Thursday · MagicTracking')
        expect(document.activeElement).toBe(app.wrapper.get('h1').element)
      } else {
        expect(app.address()).toBe('/login')
        expect(document.title).toBe('Sign in · MagicTracking')
        expect(document.activeElement?.id).toBe('main')
      }
      // The hidden page doesn't come back for a moment, which would load it again.
      expect(app.requests('/api/v1/teams')).toBe(teamReads)
    })

    it("opens Sign-out didn't finish after a slow failure", async () => {
      const { app, request } = await press()
      await wait(SIGN_OUT_QUIET_MS)
      await request.answer(500)
      expect(app.address()).toBe(FAILED)
      expect(app.alert().text()).toContain('Try again before you leave.')
      expect(document.title).toBe("Sign-out didn't finish · MagicTracking")
      expect(document.activeElement?.id).toBe('main')
    })
  })

  it('puts the status box in the page before its words, so they are read', async () => {
    const wrapper = mount(SigningOut, {
      global: { plugins: [createAppRouter(createMemoryHistory())] },
    })
    expect(wrapper.get('[role="status"]').text()).toBe('')
    await nextTick()
    expect(wrapper.get('[role="status"]').text()).toContain('Signing out…')
  })

  it('keeps every page change out while it waits, and the address where it was', async () => {
    const request = held()
    const app = await openApp('/privacy', request.signOut)
    await app.router.push(teamRoute('/decks'))
    await flushPromises()
    await app.press('Sign out')
    await wait(SIGN_OUT_QUIET_MS)
    const moves = [
      () => app.router.back(),
      () => app.router.push('/'),
      () => app.router.push('/login'),
      () => app.router.push(teamRoute('/results')),
      () => app.router.push(`${teamRoute('/decks')}#main`), // the skip link
    ]
    for (const move of moves) {
      void move()
      await flushPromises()
      expectWaiting(app)
      expect(app.address()).toBe(teamRoute('/decks'))
      expect(app.router.options.history.location).toBe(teamRoute('/decks'))
    }
    expect(app.requests(`${TEAM_API}/bootstrap`)).toBe(1)
    expect(localStorage).toHaveLength(0)
    await request.answer(200)
    expect(app.address()).toBe('/login')
  })

  it.each([
    ['answers', () => json(200, bootstrapFixture)],
    ['says the sign-in is gone', () => json(401, { error: { code: 'unauthenticated' } })],
  ])('hides a team opened just after the press, whose load %s late', async (_, late) => {
    const other = '00000000-0000-4000-8000-0000000000ff'
    let answerTeam!: (res: Response) => void
    const request = held()
    const app = await openApp(teamRoute('/decks'), request.signOut, {
      [`/api/v1/teams/${other}/bootstrap`]: () => new Promise((resolve) => (answerTeam = resolve)),
    })
    await app.press('Sign out')
    void app.router.push(`/t/${other}`)
    await flushPromises()
    await wait(SIGN_OUT_QUIET_MS)
    expectWaiting(app)
    answerTeam(late())
    await flushPromises()
    expectWaiting(app)
    expect(useSession().bootstrap.value).toBeNull()
    expect(localStorage).toHaveLength(0)
    await request.answer(200)
    expect(app.address()).toBe('/login')
  })

  it('loads no team for a switch that was waiting on a save', async () => {
    const other = '00000000-0000-4000-8000-0000000000ff'
    let save!: (res: Response) => void
    const request = held()
    const app = await openApp(teamRoute('/decks'), request.signOut, {
      '/api/v1/save': () => new Promise((resolve) => (save = resolve)),
      [`/api/v1/teams/${other}/bootstrap`]: () => json(200, bootstrapFixture),
    })
    void apiRequest('/save', { method: 'POST', schema: z.unknown() })
    void app.router.push(`/t/${other}`)
    await flushPromises()
    await app.press('Sign out')
    await wait(SIGN_OUT_QUIET_MS)
    save(json(200, {}))
    await flushPromises()
    expectWaiting(app)
    expect(app.requests(`/api/v1/teams/${other}/bootstrap`)).toBe(0)
    expect(app.address()).toBe(teamRoute('/decks'))
    expect(localStorage).toHaveLength(0)
  })

  it('does not open sign-in early for a team opened just after the press that answers 401', async () => {
    const other = '00000000-0000-4000-8000-0000000000ff'
    const request = held()
    const app = await openApp(teamRoute('/decks'), request.signOut, {
      [`/api/v1/teams/${other}/bootstrap`]: () =>
        json(401, { error: { code: 'unauthenticated', message: 'x' } }),
    })
    await app.press('Sign out')
    await app.router.push(`/t/${other}`)
    await flushPromises()
    expect(app.address()).toBe(teamRoute('/decks'))
    await request.answer(200)
    expect(app.address()).toBe('/login')
  })

  it('never shows after a quick answer to two presses', async () => {
    const request = held()
    const app = await openApp(teamRoute('/decks'), request.signOut)
    await app.press('Sign out')
    await wait(SIGN_OUT_QUIET_MS / 2)
    await app.press('Sign out')
    await request.answer(200)
    await wait(SIGN_OUT_QUIET_MS)
    expect(app.button('Continue with Google')).toBeDefined()
  })

  it('leaves the page alone when another request finds the session gone first', async () => {
    const request = held()
    const app = await openApp(teamRoute('/decks'), request.signOut, {
      '/api/v1/gone': () => json(401, { error: { code: 'unauthenticated', message: 'x' } }),
    })
    await app.press('Sign out')
    await apiRequest('/gone', { schema: z.unknown() }).catch(() => {})
    await flushPromises()
    expect(app.address()).toBe(teamRoute('/decks'))
    expect(app.wrapper.get('h1').text()).toBe('Decks')
    await request.answer(200)
    expect(app.address()).toBe('/login')
  })

  it('shows for a Sign out pressed on a team page while Try again still runs', async () => {
    const request = held()
    const app = await openApp(FAILED, request.signOut)
    await app.press('Try again')
    await wait(SIGN_OUT_QUIET_MS)
    expect(app.button('Signing out…')).toBeDefined() // its own busy button, not this page
    await app.router.push(teamRoute('/decks'))
    await flushPromises()
    await app.press('Sign out')
    await wait(SIGN_OUT_QUIET_MS)
    expectWaiting(app)
    expect(app.requests()).toBe(1)
    await request.answer(200)
    expect(app.address()).toBe('/login')
  })

  it('says the retry failed after they went Back and pressed Sign out during it', async () => {
    const request = held()
    const answers: Answer[] = [offline, request.signOut]
    const app = await openApp(teamRoute('/decks'), () => answers.shift()!())
    await app.press('Sign out')
    await app.press('Try again')
    app.router.back()
    await flushPromises()
    await app.press('Sign out')
    await wait(SIGN_OUT_QUIET_MS)
    expectWaiting(app)
    expect(app.requests()).toBe(2)
    await request.answer(500)
    expect(app.address()).toBe(FAILED)
    expect(app.alert().text()).toContain("Sign-out still didn't finish")
    expect(app.alert().text()).toContain(SERVER)
  })

  describe('on the invite page', () => {
    const [, path, , name, routes] = places.find(([from]) => from === 'the invite page')!

    it('Join team does nothing after Sign out is pressed', async () => {
      const app = await openApp(path, held().signOut, routes)
      await app.wrapper.get('#join-name').setValue('Mina')
      await app.press(name)
      await app.wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(app.requests('/api/v1/join')).toBe(0)
      expect(app.wrapper.get('h1').text()).toBe('Join Team Thursday')
    })

    it.each([200, 500])('checks another link after a %i answer, not before', async (status) => {
      const request = held()
      const app = await openApp(path, request.signOut, routes)
      const checked = app.requests('/api/v1/invites/preview')
      await app.press(name)
      await wait(SIGN_OUT_QUIET_MS)
      await app.router.push('/join#another')
      await flushPromises()
      expectWaiting(app)
      expect(app.address()).toBe('/join')
      expect(app.requests('/api/v1/invites/preview')).toBe(checked)
      await request.answer(status)
      expect(app.requests('/api/v1/invites/preview')).toBe(checked + 1)
      expect(app.wrapper.get('h1').text()).toBe('Join Team Thursday')
    })

    it('never shows after a quick answer to two presses', async () => {
      const request = held()
      const app = await openApp(path, request.signOut, routes)
      await app.press(name)
      await wait(SIGN_OUT_QUIET_MS / 2)
      await app.press(name)
      await request.answer(200)
      await wait(SIGN_OUT_QUIET_MS)
      expect(app.wrapper.get('h1').text()).toBe('Join Team Thursday')
      expect(app.button('Continue with Google')).toBeDefined()
    })

    it('takes another link out of the address at once, also after the skip link', async () => {
      const app = await openApp(path, held().signOut, routes)
      await app.router.push('/join#main')
      await flushPromises()
      await app.press(name)
      await wait(SIGN_OUT_QUIET_MS)
      await app.router.push('/join#another')
      await flushPromises()
      expectWaiting(app)
      expect(app.address()).toBe('/join')
    })

    it.each([
      [200, 'Join Team Thursday', '/join'],
      [500, 'MagicTracking', FAILED],
    ])('does not take the skip link for an invite, before a %i answer', async (...row) => {
      const [status, heading, address] = row
      const request = held()
      const app = await openApp(path, request.signOut, routes)
      const checked = app.requests('/api/v1/invites/preview')
      await app.press(name)
      await wait(SIGN_OUT_QUIET_MS)
      await app.router.push('/join#main')
      await flushPromises()
      expect(app.address()).toBe('/join')
      await request.answer(status)
      expect(app.address()).toBe(address)
      expect(app.wrapper.get('h1').text()).toBe(heading)
      expect(app.requests('/api/v1/invites/preview')).toBe(checked)
    })

    it('ends on sign-in when they left it for another page meanwhile', async () => {
      const request = held()
      const app = await openApp(path, request.signOut, routes)
      await app.press(name)
      await app.router.push('/privacy')
      await wait(SIGN_OUT_QUIET_MS)
      expectWaiting(app)
      await request.answer(200)
      expect(app.address()).toBe('/login')
    })
  })
})

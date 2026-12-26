// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createMemoryHistory } from 'vue-router'
import App from '../../../src/App.vue'
import SignOutFailed from '../../../src/components/SignOutFailed.vue'
import { resetSessionForTests, useSession } from '../../../src/composables/useSession'
import { createAppRouter } from '../../../src/router'
import { installSessionGuards } from '../../../src/router/guards'
import {
  bootstrapFixture,
  stallRequests,
  TEAM_API,
  TEST_TEAM_ID,
  teamRoute,
} from './session-fixture'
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
    requests: () => fetch.mock.calls.filter(([url]) => url === '/api/auth/sign-out').length,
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

describe("a sign-out that didn't finish (#810)", () => {
  const noTeam = { '/api/v1/teams': () => json(200, buildTeams({ teams: [] })) }
  it.each<[string, string, string, string, Record<string, Answer>]>([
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
  ])(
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

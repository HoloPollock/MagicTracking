// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import App from '../../../src/App.vue'
import {
  onClearPrivateState,
  resetSessionForTests,
  useSession,
} from '../../../src/composables/useSession'
import { leftTeam } from '../../../src/composables/useWelcome'
import { ApiError } from '../../../src/lib/api'
import { authClient } from '../../../src/lib/auth'
import { createAppRouter } from '../../../src/router'
import { installSessionGuards } from '../../../src/router/guards'
import {
  bootstrapFixture,
  readySession,
  stallRequests,
  API_PREFIX,
  TEAM_API,
  TEST_TEAM_ID,
  teamRoute,
} from './session-fixture'
import { buildJoin, buildTeam, buildTeams } from '../../builders/teams'

async function mountAt(path: string, { settle = true } = {}) {
  const router = createAppRouter(createMemoryHistory())
  installSessionGuards(router)
  const wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body })
  const navigation = router.push(path)
  if (settle) await navigation
  await flushPromises()
  return { wrapper, router }
}

const button = (wrapper: ReturnType<typeof mount>, text: string) =>
  wrapper.findAll('button').find((b) => b.text() === text)!

// A page left mounted would re-render for the next test's session under the next test's router.
enableAutoUnmount(afterEach)
beforeEach(() => {
  resetSessionForTests()
  sessionStorage.clear()
})
afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('login', () => {
  it('starts the chosen provider and returns to a safe local path', async () => {
    const signIn = vi.spyOn(authClient, 'signIn').mockReturnValue(new Promise(() => {}))
    const { wrapper } = await mountAt('/login?next=/results')
    expect(wrapper.findAll('h1').map((h) => h.text())).toEqual(['MagicTracking'])
    const mark = wrapper.get('h1.mt-wordmark svg')
    expect(mark.attributes('aria-hidden')).toBe('true')
    expect(mark.attributes('focusable')).toBe('false')
    // A visually hidden h2 names the page for screen readers.
    expect(wrapper.get('h2.mt-sr-only').text()).toBe('Sign in')

    await button(wrapper, 'Continue with Google').trigger('click')
    expect(signIn).toHaveBeenCalledWith('google', '/results')

    const [google, discord] = wrapper.findAll('.mt-auth__actions button')
    expect(google!.text()).toBe('Opening Google…')
    expect(google!.attributes('aria-busy')).toBe('true')
    // The spinner replaces the pressed button's logo; the other keeps its logos, dimmed by CSS.
    expect(google!.find('.mt-spinner').exists()).toBe(true)
    expect(google!.find('img').exists()).toBe(false)
    expect(discord!.attributes('aria-disabled')).toBe('true')
    expect(discord!.findAll('img')).toHaveLength(2)
    expect(discord!.attributes('disabled')).toBeUndefined()
    await discord!.trigger('click')
    expect(signIn).toHaveBeenCalledOnce()
  })

  it('sends no invite preview before the sign-in', async () => {
    const fetch = api({})
    const signIn = vi.spyOn(authClient, 'signIn').mockReturnValue(new Promise(() => {}))
    const { wrapper } = await mountAt('/login')
    await button(wrapper, 'Continue with Google').trigger('click')
    await flushPromises()
    expect(signIn).toHaveBeenCalledOnce()
    expect(fetch.mock.calls.filter(([url]) => url.includes('/invites/preview'))).toEqual([])
  })

  it('shows the spinner on Discord when Discord is pressed, and keeps Google’s logo', async () => {
    vi.spyOn(authClient, 'signIn').mockReturnValue(new Promise(() => {}))
    const { wrapper } = await mountAt('/login')
    await button(wrapper, 'Continue with Discord').trigger('click')

    const [google, discord] = wrapper.findAll('.mt-auth__actions button')
    expect(discord!.text()).toBe('Opening Discord…')
    expect(discord!.attributes('aria-busy')).toBe('true')
    expect(discord!.find('.mt-spinner').exists()).toBe(true)
    expect(discord!.find('img').exists()).toBe(false)
    expect(google!.attributes('aria-disabled')).toBe('true')
    expect(google!.find('.mt-spinner').exists()).toBe(false)
    expect(google!.findAll('img').map((i) => i.attributes('src'))).toEqual([
      expect.stringMatching(/google-g.*\.png$/),
    ])
  })

  it('ignores a return path to another site', async () => {
    const signIn = vi.spyOn(authClient, 'signIn').mockResolvedValue()
    const { wrapper } = await mountAt('/login?next=//evil.example')
    await button(wrapper, 'Continue with Discord').trigger('click')
    expect(signIn).toHaveBeenCalledWith('discord', '/')
  })

  it('shows each provider its own logo, with Discord in black and white for the theme', async () => {
    const { wrapper } = await mountAt('/login')
    const [google, discord] = wrapper.findAll('.mt-auth__actions button')
    expect(google!.text()).toBe('Continue with Google')
    expect(google!.classes()).toContain('mt-provider--google')
    const g = google!.findAll('img')
    expect(g.map((i) => [i.attributes('src'), i.attributes('alt')])).toEqual([
      [expect.stringMatching(/google-g.*\.png$/), ''],
    ])
    expect(discord!.text()).toBe('Continue with Discord')
    const d = discord!.findAll('img')
    expect(d.map((i) => [i.attributes('src'), i.classes(), i.attributes('alt')])).toEqual([
      [
        expect.stringMatching(/discord-symbol-black|Discord-Symbol-Black/),
        expect.arrayContaining(['mt-provider__logo--on-light']),
        '',
      ],
      [
        expect.stringMatching(/discord-symbol-white|Discord-Symbol-White/),
        expect.arrayContaining(['mt-provider__logo--on-dark']),
        '',
      ],
    ])
  })

  it('says sign-in did not finish when the provider flow cannot start', async () => {
    vi.spyOn(authClient, 'signIn').mockRejectedValue(new Error('down'))
    const { wrapper } = await mountAt('/login')
    await button(wrapper, 'Continue with Google').trigger('click')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain("Sign-in didn't finish")
    expect(button(wrapper, 'Continue with Google').attributes('aria-busy')).toBeUndefined()
  })
})

const TOKEN = 'k'.repeat(40) // a well-formed invite token (base64url, 32-128 characters)
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const myTeams = () => json(200, buildTeams({ teams: [buildTeam({ teamId: TEST_TEAM_ID })] }))
const noTeams = () => json(200, buildTeams({ teams: [] }))
/** Stubs the API by path; records request bodies so tests can check what was sent. */
function api(routes: Record<string, (init?: RequestInit) => Response | Promise<Response>>) {
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url, init) => {
    const path = url.replace(API_PREFIX, '')
    if (path === '/bootstrap' && !routes[path]) {
      return json(401, { error: { code: 'unauthenticated', message: 'x', requestId: 'r' } })
    }
    // `GET /teams` follows the bootstrap route: a member has the test team, a 403 has none.
    if (path === '/teams' && !routes[path]) {
      const boot = await routes['/bootstrap']?.(init)
      if (!boot)
        return json(401, { error: { code: 'unauthenticated', message: 'x', requestId: 'r' } })
      return boot.status === 200 ? myTeams() : boot.status === 403 ? noTeams() : boot
    }
    return (
      routes[path]?.(init) ??
      json(404, { error: { code: 'not_found', message: 'x', requestId: 'r' } })
    )
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

describe('login errors', () => {
  it('names the account’s provider after a conflict and puts it first', async () => {
    sessionStorage.setItem('mt:sign-in-provider', 'google')
    const { wrapper } = await mountAt('/login?error=provider_conflict')
    expect(wrapper.get('[role="alert"]').text()).toContain('Your account uses Discord')
    expect(wrapper.get('[role="alert"]').text()).toContain('You tried Google')
    const buttons = wrapper.findAll('.mt-auth__actions button')
    expect(buttons.map((b) => b.text())).toEqual(['Continue with Discord', 'Continue with Google'])
    // Google's brand rules forbid its G on the accent fill, so neither button gets it.
    expect(wrapper.findAll('.mt-button--primary')).toHaveLength(0)
    expect(wrapper.text()).not.toContain('Always use the same one')
  })

  it('explains a conflict without naming a provider when this tab never started one', async () => {
    sessionStorage.clear()
    const { wrapper } = await mountAt('/login?error=provider_conflict')
    expect(wrapper.get('[role="alert"]').text()).toContain(
      'Your account uses the other sign-in option',
    )
    expect(wrapper.findAll('.mt-button--primary')).toHaveLength(0)
  })

  it('remembers which provider a sign-in started with', async () => {
    sessionStorage.clear()
    vi.spyOn(authClient, 'signIn').mockReturnValue(new Promise(() => {}))
    const { wrapper } = await mountAt('/login')
    await button(wrapper, 'Continue with Discord').trigger('click')
    expect(sessionStorage.getItem('mt:sign-in-provider')).toBe('discord')
  })

  it.each(['sign_in_failed', 'something_new'])('shows the generic failure for %s', async (code) => {
    const { wrapper } = await mountAt(`/login?error=${code}`)
    expect(wrapper.get('[role="alert"]').text()).toContain("Sign-in didn't finish")
    expect(wrapper.text()).toContain('Always use the same one')
    expect(wrapper.text()).not.toContain('Log your matches')
  })
})

describe('join', () => {
  it('previews the invite in a POST body, drops the token from the URL, and never renders it', async () => {
    const fetch = api({
      '/invites/preview': () => json(200, { status: 'valid', teamName: 'Team Thursday' }),
    })
    const { wrapper, router } = await mountAt(`/join#${TOKEN}`)

    expect(router.currentRoute.value.fullPath).toBe('/join')
    expect(wrapper.html()).not.toContain(TOKEN)
    const [url, init] = fetch.mock.calls.find(([u]) => u.includes('/invites/preview'))!
    expect(url).not.toContain(TOKEN)
    expect(init).toMatchObject({ method: 'POST' })
    expect(JSON.parse(init!.body as string)).toEqual({ token: TOKEN })

    expect(wrapper.get('h1').text()).toBe('Join Team Thursday')
    expect(document.title).toBe('Join Team Thursday · MagicTracking')
    expect(button(wrapper, 'Continue with Google')).toBeDefined()
    expect(wrapper.text()).toContain('Use the same sign-in every time')
  })

  it.each([
    ['expired', 'This invite link has expired', 'Invite link expired'],
    ['revoked', 'This invite link was turned off', 'Invite link turned off'],
    ['invalid', "This invite link doesn't work", "Invite link doesn't work"],
  ])('shows the %s state without the team name', async (status, heading, title) => {
    api({ '/invites/preview': () => json(200, { status }) })
    const { wrapper } = await mountAt(`/join#${TOKEN}`)
    expect(wrapper.get('h1').text()).toBe(heading)
    expect(document.title).toBe(`${title} · MagicTracking`)
    expect(wrapper.find('a[href="/login"]').text()).toBe('Already on the team? Sign in')
    expect(wrapper.text()).not.toContain('Continue with')
  })

  it.each(['/join', '/join#', '/join#main'])(
    'asks for the link again with no token at %s (a reload after it left the URL, or the skip link)',
    async (path) => {
      const fetch = api({})
      const { wrapper } = await mountAt(path)
      expect(wrapper.get('h1').text()).toBe('Open your invite link again')
      expect(document.title).toBe('Open your invite link again · MagicTracking')
      expect(fetch.mock.calls.some(([u]) => u.includes('/invites/preview'))).toBe(false)
    },
  )

  it("drops the first link's title when a second one can't be checked", async () => {
    api({
      '/invites/preview': (init) =>
        JSON.parse(init!.body as string).token === 'second'
          ? json(500, {})
          : json(200, { status: 'expired' }),
    })
    const { wrapper, router } = await mountAt(`/join#${TOKEN}`)
    expect(document.title).toBe('Invite link expired · MagicTracking')

    await router.push('/join#second')
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Join your team')
    expect(document.title).toBe('Join your team · MagicTracking')
  })

  it('checks a second invite link opened in the same tab', async () => {
    const fetch = api({
      '/invites/preview': (init) =>
        json(200, {
          status: 'valid',
          teamName: JSON.parse(init!.body as string).token === 'second' ? 'Team Two' : 'Team One',
        }),
    })
    const { wrapper, router } = await mountAt(`/join#${TOKEN}`)
    expect(wrapper.get('h1').text()).toBe('Join Team One')

    await router.push('/join#second')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/join')
    expect(wrapper.get('h1').text()).toBe('Join Team Two')
    const bodies = fetch.mock.calls
      .filter(([u]) => u.includes('/invites/preview'))
      .map(([, i]) => JSON.parse(i!.body as string).token)
    expect(bodies).toEqual([TOKEN, 'second'])
  })

  it('ignores a token in the old /join/<token> path form and never sends it', async () => {
    const fetch = api({})
    const { wrapper, router } = await mountAt(`/join/${TOKEN}`)
    expect(router.currentRoute.value.fullPath).toBe('/join')
    expect(wrapper.get('h1').text()).toBe('Open your invite link again')
    expect(wrapper.html()).not.toContain(TOKEN)
    expect(
      fetch.mock.calls.some(([u, i]) => u.includes(TOKEN) || String(i?.body).includes(TOKEN)),
    ).toBe(false)
  })

  it('offers Try again when the preview fails, keeping the token in memory', async () => {
    let up = false
    api({
      '/invites/preview': () =>
        up
          ? json(200, { status: 'valid', teamName: 'Team Thursday' })
          : new Response('<html>', { status: 502 }),
    })
    const { wrapper } = await mountAt(`/join#${TOKEN}`)
    expect(wrapper.get('[role="alert"]').text()).toContain("Couldn't check this invite link")
    up = true
    await button(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Join Team Thursday')
    expect(document.activeElement).toBe(wrapper.get('h1').element)
  })

  it('says sign-in did not finish when the provider flow cannot start', async () => {
    api({ '/invites/preview': () => json(200, { status: 'valid', teamName: 'Team Thursday' }) })
    vi.spyOn(authClient, 'signIn').mockRejectedValue(new Error('down'))
    const { wrapper } = await mountAt(`/join#${TOKEN}`)
    await button(wrapper, 'Continue with Discord').trigger('click')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain("Sign-in didn't finish")
  })

  describe('pressing a provider button', () => {
    /** Opens a valid link, then answers every later preview with `again`; `steps` is what was sent since. */
    async function openInvite(again: () => Response | Promise<Response>) {
      const steps: string[] = []
      let opened = false
      const fetch = api({
        '/invites/preview': (init) => {
          if (!opened) return valid()
          steps.push(`preview ${tokenIn(init)}`)
          return again()
        },
      })
      const signIn = vi.spyOn(authClient, 'signIn').mockImplementation((provider) => {
        steps.push(`sign in with ${provider}`)
        return new Promise(() => {})
      })
      const mounted = await mountAt(`/join#${TOKEN}`)
      opened = true
      const press = async (name: string) => {
        await button(mounted.wrapper, `Continue with ${name}`).trigger('click')
        await flushPromises()
      }
      return { ...mounted, fetch, signIn, steps, press }
    }

    it("previews this tab's invite again before it starts the sign-in", async () => {
      const { steps, press } = await openInvite(valid)
      await press('Google')
      expect(steps).toEqual([`preview ${TOKEN}`, 'sign in with google'])
    })

    it('keeps the token out of the page, every address and storage', async () => {
      const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
        vi.spyOn(console, level),
      )
      const { wrapper, router, fetch, signIn, press } = await openInvite(valid)
      await press('Google')
      expect(signIn).toHaveBeenCalledWith('google', '/join')
      expect(router.currentRoute.value.fullPath).toBe('/join')
      expect(fetch.mock.calls.map(([url]) => url).join()).not.toContain(TOKEN)
      expect(wrapper.html()).not.toContain(TOKEN)
      expect(JSON.stringify([{ ...sessionStorage }, { ...localStorage }])).not.toContain(TOKEN)
      expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toContain(TOKEN)
    })

    it.each([
      ['expired', 'This invite link has expired'],
      ['revoked', 'This invite link was turned off'],
      ['invalid', "This invite link doesn't work"],
    ])('shows the %s screen instead of going to the provider', async (status, heading) => {
      const { wrapper, signIn, press } = await openInvite(() => json(200, { status }))
      await press('Google')
      expect(wrapper.get('h1').text()).toBe(heading)
      expect(document.activeElement).toBe(wrapper.get('h1').element)
      expect(signIn).not.toHaveBeenCalled()
      expect(sessionStorage.getItem('mt:joining-team')).toBeNull()
    })

    it.each([
      ['offline', () => Promise.reject(new TypeError('Failed to fetch'))],
      ['a server fault', down],
      [
        'too many requests',
        () => json(429, { error: { code: 'rate_limited', message: 'x', requestId: 'r' } }),
      ],
    ])('says sign-in did not finish on %s, and pressing again retries', async (_what, failure) => {
      let up = false
      const { wrapper, signIn, steps, press } = await openInvite(() => (up ? valid() : failure()))
      await press('Discord')
      expect(wrapper.get('[role="alert"]').text()).toContain("Sign-in didn't finish")
      expect(signIn).not.toHaveBeenCalled()

      up = true
      await press('Discord')
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
      expect(steps).toEqual([`preview ${TOKEN}`, `preview ${TOKEN}`, 'sign in with discord'])
    })

    it('starts one sign-in for two quick presses, showing Opening for the whole wait', async () => {
      let answer!: (response: Response) => void
      const { wrapper, steps } = await openInvite(
        () => new Promise<Response>((resolve) => (answer = resolve)),
      )
      const google = button(wrapper, 'Continue with Google')
      const discord = button(wrapper, 'Continue with Discord')
      await google.trigger('click')
      await google.trigger('click')
      await discord.trigger('click')
      expect(google.text()).toBe('Opening Google…')
      expect(discord.attributes('aria-disabled')).toBe('true')
      expect(steps).toEqual([`preview ${TOKEN}`])

      answer(valid())
      await flushPromises()
      await google.trigger('click')
      expect(google.text()).toBe('Opening Google…')
      expect(steps).toEqual([`preview ${TOKEN}`, 'sign in with google'])
    })

    it.each([
      ['another invite link opens', '/join#second'],
      ['they leave the page', '/login'],
    ])('does not go to the provider when %s during the wait', async (_what, to) => {
      let answer!: (response: Response) => void
      const { router, signIn, press } = await openInvite(
        () => new Promise<Response>((resolve) => (answer = resolve)),
      )
      await press('Google')
      const answerFirst = answer
      await router.push(to)
      answerFirst(valid())
      await flushPromises()
      expect(signIn).not.toHaveBeenCalled()
      expect(sessionStorage.getItem('mt:joining-team')).toBeNull()
    })

    it('stays when the answer comes while they are leaving, and can retry if that move fails', async () => {
      const { wrapper, router, signIn, press } = await openInvite(valid)
      let refuse!: (allowed: false) => void
      router.beforeResolve(() => new Promise<false>((resolve) => (refuse = resolve)))
      const move = router.push('/privacy')
      await vi.waitFor(() => expect(refuse).toBeDefined())
      await press('Google')
      expect(signIn).not.toHaveBeenCalled()
      expect(sessionStorage.getItem('mt:joining-team')).toBeNull()

      refuse(false)
      await move
      expect(wrapper.get('[role="alert"]').text()).toContain("Sign-in didn't finish")
      await press('Google')
      expect(signIn).toHaveBeenCalledOnce()
    })

    /** The browser shows the page again: restored after Back, or only its first load finishing late. */
    const showPage = (persisted: boolean) =>
      window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }))

    it.each([
      ['answers', () => valid()],
      ['fails', down],
    ])(
      'drops a press from before Back restored the page when its preview %s late',
      async (_what, late) => {
        const answers: ((response: Response) => void)[] = []
        const { wrapper, signIn, press } = await openInvite(
          () => new Promise<Response>((resolve) => answers.push(resolve)),
        )
        await press('Google')
        showPage(true)
        await flushPromises()
        await press('Discord')
        answers[0]!(late())
        await flushPromises()
        expect(signIn).not.toHaveBeenCalled()
        expect(button(wrapper, 'Opening Discord…')).toBeDefined()

        answers[1]!(valid())
        await flushPromises()
        expect(signIn.mock.calls).toEqual([['discord', '/join']])
      },
    )

    it('keeps a press made before the page finished loading', async () => {
      let answer!: (response: Response) => void
      const { wrapper, signIn, press } = await openInvite(
        () => new Promise<Response>((resolve) => (answer = resolve)),
      )
      await press('Google')
      showPage(false)
      await flushPromises()
      expect(button(wrapper, 'Opening Google…')).toBeDefined()
      answer(valid())
      await flushPromises()
      expect(signIn).toHaveBeenCalledOnce()
    })
  })
})

const NO_ACCESS = () =>
  json(403, { error: { code: 'access_removed', message: 'x', requestId: 'r' } })
const valid = () => json(200, { status: 'valid', teamName: 'Team Thursday' })
const joinBodies = (fetch: ReturnType<typeof api>) =>
  fetch.mock.calls
    .filter(([u]) => u.endsWith('/join'))
    .map(([, i]) => JSON.parse(String(i!.body)) as unknown)
const down = () => new Response('<html>', { status: 502 })
const tokenIn = (init?: RequestInit) => (JSON.parse(String(init!.body)) as { token: string }).token
/** Types a name into the join form's field and presses "Join team" (or "Try again"). */
async function submitName(wrapper: ReturnType<typeof mount>, name = '  Mina Torres ') {
  await wrapper.get('#join-name').setValue(name)
  await wrapper.get('form').trigger('submit')
  await flushPromises()
}
/**
 * Signed out on a valid link, then back from the provider at /join (a fresh page load), where the
 * name form waits; `submit` types a name and presses Join team.
 */
async function returnFromProvider(join: (init?: RequestInit) => Response, { submit = true } = {}) {
  resetSessionForTests()
  api({ '/invites/preview': valid })
  const spy = vi.spyOn(authClient, 'signIn').mockResolvedValue()
  const first = await mountAt(`/join#${TOKEN}`)
  await button(first.wrapper, 'Continue with Google').trigger('click')
  await flushPromises()
  expect(spy).toHaveBeenCalledWith('google', '/join')
  first.wrapper.unmount()
  resetSessionForTests()
  let joined = false
  const fetch = api({
    '/join': (init) => {
      joined = true
      return join(init)
    },
    '/bootstrap': () => (joined ? json(200, bootstrapFixture) : NO_ACCESS()),
  })
  const mounted = await mountAt('/join')
  if (submit) await submitName(mounted.wrapper)
  return { fetch, ...mounted }
}

describe('join: redeeming the invite', () => {
  it('signed out: back from the provider it asks for a name, joins with only that name, and welcomes on the logger', async () => {
    let answer!: (r: Response) => void
    const { fetch, wrapper, router } = await returnFromProvider(
      () => new Promise<Response>((r) => (answer = r)) as unknown as Response,
      { submit: false },
    )
    expect(wrapper.get('h1').text()).toBe('Join Team Thursday')
    expect(document.title).toBe('Join Team Thursday · MagicTracking')
    expect(joinBodies(fetch)).toEqual([]) // joining no longer starts by itself
    const field = wrapper.get('#join-name')
    expect(wrapper.get('label[for="join-name"]').text()).toBe('Your name on this team')
    expect(field.attributes('aria-describedby')).toBe('join-name-help')
    expect(wrapper.get('#join-name-help').text()).toBe(
      "Teammates see this on matches and results. Up to 40 characters. You can change it later. Don't include other personal details.",
    )
    expect((field.element as HTMLInputElement).value).toBe('')

    await submitName(wrapper)
    expect(button(wrapper, 'Joining Team Thursday…').attributes('aria-busy')).toBe('true')
    expect(wrapper.get('.jn-fields').attributes('inert')).toBeDefined()
    expect(joinBodies(fetch)).toEqual([{ displayName: 'Mina Torres' }])
    // The name never went into storage or the URL.
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('Mina')
    expect(router.currentRoute.value.fullPath).toBe('/join')

    answer(json(200, buildJoin('joined', { teamId: TEST_TEAM_ID })))
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(teamRoute()))
    await vi.waitFor(() =>
      expect(wrapper.get('[role="status"] .mt-alert__title').text()).toBe(
        'Welcome to Team Thursday',
      ),
    )
    expect(useSession().status.value).toBe('ready')
  })

  it('signed in, not a member: one Join team button sends the token once, then goes to the logger', async () => {
    let answer!: (r: Response) => void
    const fetch = api({
      '/invites/preview': valid,
      '/bootstrap': NO_ACCESS,
      '/join': () => new Promise<Response>((r) => (answer = r)) as unknown as Response,
    })
    const { wrapper, router } = await mountAt(`/join#${TOKEN}`)
    expect(wrapper.text()).not.toContain('Continue with')
    expect(button(wrapper, 'Not you? Sign out')).toBeDefined()
    const signOut = vi.spyOn(authClient, 'signOut').mockResolvedValue()

    await submitName(wrapper)
    await wrapper.get('form').trigger('submit')
    await button(wrapper, 'Not you? Sign out').trigger('click')
    await flushPromises()
    expect(joinBodies(fetch)).toEqual([{ token: TOKEN, displayName: 'Mina Torres' }])
    expect(signOut).not.toHaveBeenCalled() // no sign-out while the join is pending

    fetch.mockImplementation(async (url) =>
      url.endsWith('/bootstrap')
        ? json(200, bootstrapFixture)
        : url.endsWith('/teams')
          ? myTeams()
          : json(404, {}),
    )
    answer(json(200, buildJoin('already_member', { teamId: TEST_TEAM_ID })))
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(teamRoute()))
    await flushPromises()
    expect(wrapper.text()).not.toContain('Welcome to')
    expect(wrapper.html()).not.toContain(TOKEN)
  })

  it('sends a member who opens an invite link straight to the logger, without joining', async () => {
    const fetch = api({
      '/invites/preview': valid,
      '/bootstrap': () => json(200, bootstrapFixture),
    })
    const { wrapper, router } = await mountAt(`/join#${TOKEN}`)
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(teamRoute()))
    expect(joinBodies(fetch)).toEqual([])
    expect(wrapper.text()).not.toContain('Welcome to')
  })

  it('neither checks the invite nor redirects when the page unmounts while clearing the token', async () => {
    const fetch = api({
      '/invites/preview': valid,
      '/bootstrap': () => json(200, bootstrapFixture),
    })
    const router = createAppRouter(createMemoryHistory())
    installSessionGuards(router)
    const realReplace = router.replace.bind(router)
    let clearToken!: () => void
    const replace = vi
      .spyOn(router, 'replace')
      .mockImplementation((to) =>
        typeof to === 'object' && 'name' in to && to.name === 'join'
          ? new Promise((resolve) => (clearToken = () => resolve(realReplace(to))))
          : realReplace(to),
      )
    const wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body })
    await router.push(`/join#${TOKEN}`)
    await vi.waitFor(() => expect(clearToken).toBeDefined())

    wrapper.unmount()
    clearToken()
    await flushPromises()

    expect(fetch.mock.calls.some(([u]) => u.includes('/invites/preview'))).toBe(false)
    expect(replace).not.toHaveBeenCalledWith('/')
  })

  it('does not redirect a member who leaves the page while their teams are loading', async () => {
    let answer!: (r: Response) => void
    api({
      '/invites/preview': valid,
      '/teams': () => new Promise<Response>((r) => (answer = r)) as unknown as Response,
    })
    const { wrapper, router } = await mountAt(`/join#${TOKEN}`)
    await vi.waitFor(() => expect(answer).toBeDefined())
    const replace = vi.spyOn(router, 'replace')

    wrapper.unmount()
    answer(myTeams())
    await flushPromises()

    expect(replace).not.toHaveBeenCalled()
  })

  it('titles the page like its heading when the team list fails after sign-in, then names the team', async () => {
    sessionStorage.setItem('mt:joining-team', 'Team Thursday')
    api({ '/teams': () => json(500, {}) })
    const { wrapper } = await mountAt('/join')
    expect(wrapper.get('h1').text()).toBe('Join your team')
    expect(document.title).toBe('Join your team · MagicTracking')

    api({ '/teams': noTeams })
    await button(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Join Team Thursday')
    expect(document.title).toBe('Join Team Thursday · MagicTracking')
  })

  it('shows the removed-access screen and does not restore access', async () => {
    const { router } = await returnFromProvider(() => json(200, buildJoin('access_removed')))
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('access-required'))
  })

  it.each([
    ['expired', 'This invite link has expired'],
    ['revoked', 'This invite link was turned off'],
    ['invalid', "This invite link doesn't work"],
  ] as const)(
    'shows the %s screen from POST /join without the team name',
    async (outcome, heading) => {
      const { wrapper } = await returnFromProvider(() => json(200, buildJoin(outcome)))
      expect(wrapper.get('h1').text()).toBe(heading)
      expect(document.activeElement).toBe(wrapper.get('h1').element)
      expect(wrapper.text()).not.toContain('Team Thursday')
    },
  )

  it('treats a refused join as a broken link, and lost access as removed access, without retrying', async () => {
    const bad = await returnFromProvider(() =>
      json(422, { error: { code: 'validation_failed', message: 'x', requestId: 'r' } }),
    )
    expect(bad.wrapper.get('h1').text()).toBe("This invite link doesn't work")
    expect(bad.wrapper.text()).not.toContain('Try again')
    bad.wrapper.unmount()
    const gone = await returnFromProvider(NO_ACCESS)
    await vi.waitFor(() => expect(gone.router.currentRoute.value.name).toBe('access-required'))
  })

  it('does not treat a later /join as a return when the invite was only viewed', async () => {
    api({ '/invites/preview': valid })
    const first = await mountAt(`/join#${TOKEN}`)
    expect(first.wrapper.get('h1').text()).toBe('Join Team Thursday')
    first.wrapper.unmount()
    const fetch = api({})
    const { wrapper } = await mountAt('/join')
    expect(wrapper.get('h1').text()).toBe('Open your invite link again')
    expect(joinBodies(fetch)).toEqual([])
  })

  it('lets a new invite link win over a leftover sign-in marker from another invite', async () => {
    sessionStorage.setItem('mt:joining-team', 'Team Old')
    const fetch = api({ '/invites/preview': valid })
    const { wrapper } = await mountAt(`/join#${TOKEN}`)
    const previews = fetch.mock.calls.filter(([u]) => u.endsWith('/invites/preview'))
    expect(previews.map(([, i]) => JSON.parse(String(i!.body)) as unknown)).toEqual([
      { token: TOKEN },
    ])
    expect(joinBodies(fetch)).toEqual([])
    expect(wrapper.get('h1').text()).toBe('Join Team Thursday')
    expect(wrapper.text()).not.toContain('Team Old')
    expect(sessionStorage.getItem('mt:joining-team')).toBeNull()
  })

  it.each([
    ['', 'Enter your name.'],
    ['   ', 'Enter your name.'],
    ['x'.repeat(41), 'Use 40 characters or fewer.'],
  ])('checks the name %j on Join team without sending it', async (name, message) => {
    const fetch = api({ '/invites/preview': valid, '/bootstrap': NO_ACCESS })
    const { wrapper } = await mountAt(`/join#${TOKEN}`)
    await submitName(wrapper, name)
    const field = wrapper.get('#join-name')
    expect(wrapper.get('#join-name-error').text()).toBe(message)
    expect(field.attributes('aria-invalid')).toBe('true')
    expect(field.attributes('aria-describedby')).toBe('join-name-error join-name-help')
    expect(document.activeElement).toBe(field.element)
    expect(joinBodies(fetch)).toEqual([])
    expect(wrapper.find('[role="alert"]').exists()).toBe(false) // one field: no error summary
  })

  it('shows a 422 name error from the server on the field as fixed text, not as a page alert', async () => {
    const { wrapper } = await returnFromProvider(() =>
      json(422, {
        error: {
          code: 'validation_failed',
          message: 'x',
          requestId: 'r',
          fieldErrors: { displayName: [{ code: 'too_small', message: 'Name is required.' }] },
        },
      }),
    )
    expect(wrapper.get('h1').text()).toBe('Join Team Thursday')
    // Raw validator text never reaches people (DESIGN_SYSTEM §8).
    expect(wrapper.get('#join-name-error').text()).toBe('Check this field and try again.')
    expect(document.activeElement).toBe(wrapper.get('#join-name').element)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('goes straight to the logger when the provider brings back someone already on the team', async () => {
    api({ '/invites/preview': valid })
    vi.spyOn(authClient, 'signIn').mockResolvedValue()
    const first = await mountAt(`/join#${TOKEN}`)
    await button(first.wrapper, 'Continue with Google').trigger('click')
    await flushPromises()
    first.wrapper.unmount()
    resetSessionForTests()
    const fetch = api({ '/bootstrap': () => json(200, bootstrapFixture) })
    const { router } = await mountAt('/join')
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(teamRoute()))
    expect(joinBodies(fetch)).toEqual([])
  })

  it('retries a failed Join team with the same token', async () => {
    let up = false
    const fetch = api({
      '/invites/preview': valid,
      '/bootstrap': NO_ACCESS,
      '/join': () =>
        up
          ? json(200, buildJoin('invalid'))
          : json(503, { error: { code: 'internal', message: 'x', requestId: 'r' } }),
    })
    vi.spyOn(authClient, 'signOut').mockResolvedValue()
    const { wrapper } = await mountAt(`/join#${TOKEN}`)
    await submitName(wrapper)
    expect(wrapper.get('[role="alert"]').text()).toContain("Couldn't join Team Thursday")
    expect(wrapper.get('[role="alert"]').text()).toContain('Your name is still here.')
    expect((wrapper.get('#join-name').element as HTMLInputElement).value).toBe('  Mina Torres ')
    up = true
    expect(button(wrapper, 'Try again')).toBeDefined()
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    const body = { token: TOKEN, displayName: 'Mina Torres' }
    expect(joinBodies(fetch)).toEqual([body, body])
    expect(wrapper.get('h1').text()).toBe("This invite link doesn't work")
  })

  it('keeps focus on Join team while a join submitted with Enter is pending, and after it fails', async () => {
    let answer!: (r: Response) => void
    api({
      '/invites/preview': valid,
      '/bootstrap': NO_ACCESS,
      '/join': () => new Promise<Response>((r) => (answer = r)) as unknown as Response,
    })
    const { wrapper } = await mountAt(`/join#${TOKEN}`)
    const field = wrapper.get('#join-name')
    ;(field.element as HTMLInputElement).focus()
    await submitName(wrapper) // the form's submit event, as Enter in the field sends it
    const submit = wrapper.get('button[type="submit"]').element
    expect(wrapper.get('.jn-fields').attributes('inert')).toBeDefined()
    expect(document.activeElement).toBe(submit)

    answer(json(503, { error: { code: 'internal', message: 'x', requestId: 'r' } }))
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain("Couldn't join Team Thursday")
    expect(document.activeElement).toBe(submit)
  })

  it('back from the provider, Not you? Sign out asks for the invite link again', async () => {
    const { wrapper } = await returnFromProvider(() => json(200, buildJoin('invalid')), {
      submit: false,
    })
    const signOut = vi.spyOn(authClient, 'signOut').mockResolvedValue()
    await button(wrapper, 'Not you? Sign out').trigger('click')
    await flushPromises()
    expect(signOut).toHaveBeenCalledOnce()
    expect(wrapper.get('h1').text()).toBe('Open your invite link again')
    expect(document.activeElement).toBe(wrapper.get('h1').element)
    expect(wrapper.find('[role="status"]').exists()).toBe(false) // not stuck on "Checking…"
    expect(wrapper.get('a.mt-button--tertiary').attributes('href')).toBe('/login')
  })

  it('ignores a pending join once another invite link opens in the tab', async () => {
    let answer!: (r: Response) => void
    const fetch = api({
      '/invites/preview': valid,
      '/bootstrap': NO_ACCESS,
      '/join': () => new Promise<Response>((r) => (answer = r)) as unknown as Response,
    })
    const { wrapper, router } = await mountAt(`/join#${TOKEN}`)
    await submitName(wrapper)
    const NEXT = 'n'.repeat(40)
    await router.push(`/join#${NEXT}`)
    await flushPromises()
    answer(json(200, buildJoin('expired')))
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Join Team Thursday') // the new link, not "expired"
    await submitName(wrapper)
    expect(joinBodies(fetch).at(-1)).toEqual({ token: NEXT, displayName: 'Mina Torres' })
  })

  describe('a second link opened while the first is still being checked', () => {
    /** Long enough for a late answer to be read and acted on: nothing on screen may change. */
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
    const signedOut = () =>
      json(401, { error: { code: 'unauthenticated', message: 'x', requestId: 'r' } })

    /** A team list whose first read hangs until `answerFirst`; later reads get `next`. */
    function slowFirstTeams(next: () => Response) {
      let answer: ((r: Response) => void) | undefined
      let reads = 0
      return {
        teams: () => (reads++ ? next() : new Promise<Response>((resolve) => (answer = resolve))),
        async answerFirst(response: Response) {
          await vi.waitFor(() => expect(answer).toBeDefined())
          answer!(response)
          await settle()
        },
        asked: () => vi.waitFor(() => expect(answer).toBeDefined()),
      }
    }

    /** Opens link one, whose team list hangs until `answerFirst`, then link two in the same tab. */
    async function openTwo(secondTeams: () => Response) {
      const { teams, answerFirst, asked } = slowFirstTeams(secondTeams)
      const fetch = api({
        '/invites/preview': (init) =>
          json(200, {
            status: 'valid',
            teamName: tokenIn(init) === 'two' ? 'Team Two' : 'Team One',
          }),
        '/teams': teams,
        '/join': () => json(200, buildJoin('expired')),
      })
      const { wrapper, router } = await mountAt('/join#one')
      await asked()
      await router.push('/join#two')
      await flushPromises()
      return { fetch, wrapper, router, answerFirst }
    }

    it.each([
      ['signed out', signedOut],
      ['a failure', down],
      ['a team', myTeams],
    ])('keeps the second link when the first answers late with %s', async (_what, late) => {
      const { fetch, wrapper, router, answerFirst } = await openTwo(noTeams)
      await answerFirst(late())
      expect(router.currentRoute.value.fullPath).toBe('/join')
      expect(wrapper.get('h1').text()).toBe('Join Team Two')
      expect(wrapper.html()).not.toMatch(/#(one|two)/)
      await submitName(wrapper)
      expect(joinBodies(fetch)).toEqual([{ token: 'two', displayName: 'Mina Torres' }])
    })

    it('keeps the second link signed out when the first answers late with no team', async () => {
      const { wrapper, answerFirst } = await openTwo(signedOut)
      await answerFirst(noTeams())
      expect(wrapper.get('h1').text()).toBe('Join Team Two')
      expect(button(wrapper, 'Continue with Google')).toBeDefined()
      expect(wrapper.find('#join-name').exists()).toBe(false)
    })

    it('keeps a link opened while the page back from sign-in is still checking who it is', async () => {
      sessionStorage.setItem('mt:joining-team', 'Team One')
      const { teams, answerFirst } = slowFirstTeams(noTeams)
      api({
        '/invites/preview': () => json(200, { status: 'valid', teamName: 'Team Two' }),
        '/teams': teams,
      })
      const { wrapper, router } = await mountAt('/join')
      await router.push('/join#two')
      await flushPromises()
      await answerFirst(myTeams())
      expect(router.currentRoute.value.fullPath).toBe('/join')
      expect(wrapper.get('h1').text()).toBe('Join Team Two')
    })

    it("leaves focus in the second link's form when the first one's Try again answers late", async () => {
      const { teams, answerFirst, asked } = slowFirstTeams(noTeams)
      let up = false
      api({ '/invites/preview': () => (up ? valid() : down()), '/teams': teams })
      const { wrapper, router } = await mountAt('/join#one')
      up = true
      await button(wrapper, 'Try again').trigger('click')
      await asked()
      await router.push('/join#two')
      await flushPromises()
      const field = wrapper.get<HTMLInputElement>('#join-name').element
      field.focus()
      await answerFirst(noTeams())
      expect(document.activeElement).toBe(field)
    })

    it("a third link cancels the second one's preview after the first answers late", async () => {
      const previews = new Map<string, { signal: AbortSignal; answer: (r: Response) => void }>()
      let answerFirst!: (r: Response) => void
      let reads = 0
      vi.stubGlobal(
        'fetch',
        vi.fn(
          (url: string, init: RequestInit) =>
            new Promise<Response>((resolve) => {
              if (url.endsWith('/teams')) {
                if (reads++) resolve(noTeams())
                else answerFirst = resolve
              } else previews.set(tokenIn(init), { signal: init.signal!, answer: resolve })
            }),
        ),
      )
      const named = (teamName: string) => json(200, { status: 'valid', teamName })
      const { wrapper, router } = await mountAt('/join#one')
      previews.get('one')!.answer(named('Team One'))
      await vi.waitFor(() => expect(answerFirst).toBeDefined())
      await router.push('/join#two')
      await vi.waitFor(() => expect(previews.has('two')).toBe(true))
      answerFirst(noTeams())
      await settle()
      await router.push('/join#three')
      await vi.waitFor(() => expect(previews.has('three')).toBe(true))
      expect(previews.get('two')!.signal.aborted).toBe(true)

      previews.get('three')!.answer(named('Team Three'))
      previews.get('two')!.answer(named('Team Two'))
      await settle()
      expect(wrapper.get('h1').text()).toBe('Join Team Three')
    })

    it("shows the second link when it replaces the first one's unanswered preview", async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(
          (url: string, init: RequestInit) =>
            new Promise<Response>((resolve, reject) => {
              if (url.endsWith('/teams')) resolve(noTeams())
              else if (tokenIn(init) === 'two') setTimeout(() => resolve(valid()), 5)
              else
                init.signal!.addEventListener('abort', () => reject(init.signal!.reason as Error))
            }),
        ),
      )
      const { wrapper, router } = await mountAt('/join#one')
      await router.push('/join#two')
      await flushPromises()
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
      await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Join Team Thursday'))
    })
  })

  describe('an answer that comes after a second link, a sign-out, or leaving', () => {
    /** A response the test gives when it wants to. */
    function held() {
      let answer!: (r: Response) => void
      const response = new Promise<Response>((resolve) => (answer = resolve))
      return {
        response,
        async answer(r: Response) {
          answer(r)
          await flushPromises()
        },
      }
    }
    const nameError = () =>
      json(422, {
        error: {
          code: 'validation_failed',
          message: 'x',
          requestId: 'r',
          fieldErrors: { displayName: [{ code: 'too_small', message: 'x' }] },
        },
      })
    /** Links `#one` and `#two` name Team One and Team Two. */
    const twoLinks = (init?: RequestInit) => {
      const teamName = tokenIn(init) === 'two' ? 'Team Two' : 'Team One'
      return json(200, { status: 'valid', teamName })
    }

    it("shows neither form nor sign-in for the second link until it knows who's here", async () => {
      const second = held()
      const teams = vi.fn<() => Response | Promise<Response>>(noTeams)
      api({ '/invites/preview': twoLinks, '/teams': teams })
      const { wrapper, router } = await mountAt('/join#one')
      expect(wrapper.find('#join-name').exists()).toBe(true)

      teams.mockReturnValue(second.response)
      await router.push('/join#two')
      await flushPromises()
      expect(teams).toHaveBeenCalledTimes(2)
      expect(wrapper.get('h1').text()).toBe('Checking your invite…')
      expect(wrapper.findAll('button')).toEqual([]) // no Join, Sign out or provider buttons

      await second.answer(noTeams())
      expect(wrapper.get('h1').text()).toBe('Join Team Two')
      expect(wrapper.find('#join-name').exists()).toBe(true)
    })

    it('checks a link opened during sign-out only once the sign-out has finished', async () => {
      let signedIn = true
      let finish!: () => void
      vi.spyOn(authClient, 'signOut').mockReturnValue(
        new Promise((resolve) => {
          finish = () => {
            signedIn = false
            resolve()
          }
        }),
      )
      const fetch = api({
        '/invites/preview': twoLinks,
        '/bootstrap': () =>
          signedIn ? NO_ACCESS() : json(401, { error: { code: 'unauthenticated' } }),
      })
      const { wrapper, router } = await mountAt('/join#one')
      await button(wrapper, 'Not you? Sign out').trigger('click')
      fetch.mockClear()
      await router.push('/join#two')
      await flushPromises()
      expect(fetch).not.toHaveBeenCalled()
      expect(wrapper.get('h1').text()).toBe('Checking your invite…')

      finish()
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe('Join Team Two')
      expect(button(wrapper, 'Continue with Google')).toBeDefined()
      expect(wrapper.find('#join-name').exists()).toBe(false)
    })

    it('checks a link opened during a sign-out that never answers once its time is up', async () => {
      const { silent, expire } = stallRequests(15_000)
      const fetch = api({ '/invites/preview': twoLinks, '/bootstrap': NO_ACCESS })
      const answered = fetch.getMockImplementation()!
      fetch.mockImplementation((url, init) =>
        url === '/api/auth/sign-out' ? silent(init) : answered(url, init),
      )
      const { wrapper, router } = await mountAt('/join#one')
      await button(wrapper, 'Not you? Sign out').trigger('click')
      await router.push('/join#two')
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe('Checking your invite…')
      expire()
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe('Join Team Two')
    })

    it('after a failed sign-out, Sign in on a second link that expired still says so', async () => {
      let fail!: (reason: Error) => void
      vi.spyOn(authClient, 'signOut').mockReturnValue(new Promise((_, reject) => (fail = reject)))
      api({
        '/invites/preview': (init) =>
          tokenIn(init) === 'two' ? json(200, { status: 'expired' }) : twoLinks(init),
        '/bootstrap': NO_ACCESS,
      })
      const { wrapper, router } = await mountAt('/join#one')
      await button(wrapper, 'Not you? Sign out').trigger('click')
      await router.push('/join#two')
      fail(new ApiError(0, 'network_error', 'x'))
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe('This invite link has expired')
      expect(wrapper.get('a.mt-button--tertiary').attributes('href')).toBe('/login?signout=failed')
    })

    it('says a sign-out failed even if they left the invite page while it ran', async () => {
      let fail!: (reason: Error) => void
      vi.spyOn(authClient, 'signOut').mockReturnValue(new Promise((_, reject) => (fail = reject)))
      api({ '/invites/preview': twoLinks, '/bootstrap': NO_ACCESS })
      const { wrapper, router } = await mountAt('/join#one')
      await button(wrapper, 'Not you? Sign out').trigger('click')
      await router.push('/join#two')
      await router.push('/privacy')
      fail(new ApiError(0, 'network_error', 'x'))
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/login?signout=failed')
    })

    it('never sends a link they left behind while the sign-out was running', async () => {
      let finish!: () => void
      vi.spyOn(authClient, 'signOut').mockReturnValue(new Promise((resolve) => (finish = resolve)))
      const fetch = api({ '/invites/preview': twoLinks, '/bootstrap': NO_ACCESS })
      const { wrapper, router } = await mountAt('/join#one')
      await button(wrapper, 'Not you? Sign out').trigger('click')
      await router.push('/join#two')
      await router.push('/privacy')
      fetch.mockClear()
      finish()
      await flushPromises()
      expect(fetch).not.toHaveBeenCalled()
    })

    /** Link one's name form; `answer` answers its first "Join team", and a success puts them on a team. */
    async function openForm() {
      const joins = [held(), held()]
      let sent = 0
      let joined = false
      const fetch = api({
        '/invites/preview': twoLinks,
        '/bootstrap': () => (joined ? json(200, bootstrapFixture) : NO_ACCESS()),
        '/join': () => joins[sent++]!.response,
      })
      const mounted = await mountAt('/join#one')
      return {
        ...mounted,
        fetch,
        serverJoins: () => void (joined = true),
        answer(r: Response) {
          joined = r.status === 200
          return joins[0]!.answer(r)
        },
      }
    }

    async function pressJoin() {
      const opened = await openForm()
      await submitName(opened.wrapper)
      expect(joinBodies(opened.fetch)).toHaveLength(1)
      return opened
    }

    const outcomes: [string, () => Response][] = [
      ['a success', () => json(200, buildJoin('joined'))],
      ['a name error', nameError],
      ['a failure', down],
    ]

    it.each([
      ...outcomes,
      ['removed access', () => json(200, buildJoin('access_removed'))],
      ['a refusal', NO_ACCESS],
    ] as typeof outcomes)(
      'stays on the page they left for when Join team answers late with %s',
      async (_what, late) => {
        const { router, answer } = await pressJoin()
        await router.push('/privacy')
        await answer(late())
        expect(router.currentRoute.value.fullPath).toBe('/privacy')
      },
    )

    it('goes on joining when the same link is opened again before the answer', async () => {
      const { wrapper, router, fetch, answer } = await pressJoin()
      await router.push('/join#one')
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/join') // the token left the address again
      expect(button(wrapper, 'Joining Team One…')).toBeDefined()
      await answer(json(200, buildJoin('joined')))
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(teamRoute()))
      expect(joinBodies(fetch)).toHaveLength(1)
    })

    it('opens the new team on the next visit when the join succeeded after they left', async () => {
      const { router, answer } = await pressJoin()
      await router.push('/privacy')
      await answer(json(200, buildJoin('joined')))
      await router.push('/')
      expect(router.currentRoute.value.fullPath).toBe(teamRoute())
      expect(useSession().status.value).toBe('ready')
    })

    it('keeps a team page they already reached when the join answers after it loaded', async () => {
      const { wrapper, router, answer, serverJoins } = await pressJoin()
      serverJoins()
      await router.push('/')
      await flushPromises()
      expect(wrapper.find('nav').exists()).toBe(true)
      await answer(json(200, buildJoin('joined')))
      expect(router.currentRoute.value.fullPath).toBe(teamRoute())
      expect(wrapper.find('nav').exists()).toBe(true) // not back to "Loading your team…"
    })

    const joinedOk = () => json(200, buildJoin('joined'))
    /** Starts a move that waits for `finish`, as a page still loading does. */
    async function slowMove({ router }: Awaited<ReturnType<typeof mountAt>>, path = '/privacy') {
      let open!: () => void
      const loading = new Promise<void>((resolve) => (open = resolve))
      const stop = router.beforeResolve((to) => (to.path === path ? loading : undefined))
      const move = router.push(path)
      await flushPromises()
      return async () => {
        stop()
        open()
        await move
        await flushPromises()
      }
    }

    it.each([
      ['a success', joinedOk],
      ['a refusal', NO_ACCESS],
    ])('lets a move made while the join is pending win over %s', async (_what, late) => {
      const page = await pressJoin()
      const finish = await slowMove(page)
      await page.answer(late())
      await finish()
      expect(page.router.currentRoute.value.fullPath).toBe('/privacy')
    })

    it.each(['before', 'after'])(
      'lets a move that was loading when Join team was pressed win over an answer %s it ends',
      async (when) => {
        const page = await openForm()
        const finish = await slowMove(page)
        await submitName(page.wrapper)
        if (when === 'before') await page.answer(joinedOk())
        await finish()
        if (when === 'after') await page.answer(joinedOk())
        expect(page.router.currentRoute.value.fullPath).toBe('/privacy')
      },
    )

    it('lets the latest of two moves win when the first is dropped before the answer', async () => {
      const page = await pressJoin()
      const finishFirst = await slowMove(page)
      const finishSecond = await slowMove(page, '/login')
      await finishFirst()
      await page.answer(joinedOk())
      await finishSecond()
      expect(page.router.currentRoute.value.fullPath).toBe('/login')
    })

    it('joins with a second link opened while a move away was still loading', async () => {
      const page = await openForm()
      const finish = await slowMove(page)
      await page.router.push('/join#two')
      await flushPromises()
      await submitName(page.wrapper)
      await page.answer(joinedOk())
      await finish()
      expect(page.router.currentRoute.value.fullPath).toBe(teamRoute())
    })

    it("keeps the second link's form when going home failed before the first one joined", async () => {
      const { wrapper, router, answer } = await pressJoin()
      await router.push('/join#two')
      const stop = router.beforeResolve(() => false)
      await router.push('/')
      stop()
      await answer(joinedOk())
      expect(router.currentRoute.value.fullPath).toBe('/join')
      expect(wrapper.get('h1').text()).toBe('Join Team Two')
    })

    it.each([
      ['is refused', () => false],
      [
        "can't load",
        () => {
          throw new Error('chunk')
        },
      ],
    ])('still opens the team after a move away that %s', async (_what, guard) => {
      const { wrapper, router, answer } = await openForm()
      const stop = router.beforeResolve(guard)
      await router.push('/privacy').catch(() => undefined)
      stop()
      await submitName(wrapper)
      await answer(joinedOk())
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(teamRoute()))
    })

    it('stays on the page they left for when a further move from it fails', async () => {
      const { router, answer } = await pressJoin()
      await router.push('/privacy')
      const stop = router.beforeResolve(() => {
        throw new Error('chunk')
      })
      await router.push('/login').catch(() => undefined)
      stop()
      await answer(joinedOk())
      expect(router.currentRoute.value.fullPath).toBe('/privacy')
    })

    it.each([
      ['straight from the form', undefined],
      ['after opening a second link', '/join#two'],
    ])('opens the new team from the no-team page they reached %s', async (_what, second) => {
      const { wrapper, router, answer } = await pressJoin()
      if (second) await router.push(second)
      await router.push('/')
      await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe("You're not on a team yet"))
      await answer(joinedOk())
      await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(teamRoute()))
      expect(wrapper.text()).toContain('Welcome to Team Thursday')
    })

    it('leaves the no-team page alone when they are already moving on from it', async () => {
      const page = await pressJoin()
      await page.router.push('/')
      const finish = await slowMove(page)
      await page.answer(joinedOk())
      await finish()
      expect(page.router.currentRoute.value.fullPath).toBe('/privacy')
    })

    it('checks the same link again when it is reopened with no join pending', async () => {
      const preview = vi.fn<(init?: RequestInit) => Response>(down)
      api({ '/invites/preview': preview, '/bootstrap': NO_ACCESS })
      const { wrapper, router } = await mountAt('/join#one')
      expect(wrapper.get('[role="alert"]').text()).toContain("Couldn't check this invite link")
      preview.mockImplementation(twoLinks)
      await router.push('/join#one')
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe('Join Team One')
    })

    it.each(outcomes)(
      "leaves the second link's form alone when the first one's join ends in %s",
      async (what, late) => {
        const { wrapper, router, fetch, answer } = await pressJoin()
        await router.push('/join#two')
        await flushPromises()
        expect(wrapper.get('h1').text()).toBe('Join Team Two')
        expect(wrapper.get('.jn-fields').attributes('inert')).toBeUndefined()
        expect(button(wrapper, 'Join team').attributes('aria-disabled')).toBeUndefined()

        const cleared = vi.fn()
        const stop = onClearPrivateState(cleared)
        await submitName(wrapper, 'Mina')
        expect(joinBodies(fetch).at(-1)).toEqual({ token: 'two', displayName: 'Mina' })
        const before = wrapper.html()
        expect(before).toContain('Joining Team Two…')
        await answer(late())
        stop()
        expect(cleared).toHaveBeenCalledTimes(what === 'a success' ? 1 : 0)
        expect(router.currentRoute.value.fullPath).toBe('/join')
        expect(wrapper.html()).toBe(before)
      },
    )

    it("drops the first link's name error when the second one opens", async () => {
      api({ '/invites/preview': twoLinks, '/bootstrap': NO_ACCESS })
      const { wrapper, router } = await mountAt('/join#one')
      await submitName(wrapper, ' ')
      expect(wrapper.find('#join-name-error').exists()).toBe(true)
      await router.push('/join#two')
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe('Join Team Two')
      expect(wrapper.find('#join-name-error').exists()).toBe(false)
    })

    it("drops the first link's failed join when the second one opens", async () => {
      api({ '/invites/preview': twoLinks, '/bootstrap': NO_ACCESS, '/join': down })
      const { wrapper, router } = await mountAt('/join#one')
      await submitName(wrapper)
      expect(wrapper.get('[role="alert"]').text()).toContain("Couldn't join Team One")
      await router.push('/join#two')
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe('Join Team Two')
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    })

    it('checks a link opened from "Open your invite link again" and shows its form', async () => {
      const fetch = api({ '/invites/preview': twoLinks, '/bootstrap': NO_ACCESS })
      const { wrapper, router } = await mountAt('/join')
      expect(wrapper.get('h1').text()).toBe('Open your invite link again')
      await router.push('/join#two')
      await flushPromises()
      const checked = fetch.mock.calls.filter(([url]) => url.endsWith('/invites/preview'))
      expect(checked.map(([, init]) => tokenIn(init))).toEqual(['two'])
      expect(wrapper.get('h1').text()).toBe('Join Team Two')
      expect(wrapper.find('#join-name').exists()).toBe(true)
    })

    it.each([
      ['loads', twoLinks, 'Join Team Two'],
      ["can't be checked either", down, 'Join your team'],
    ])("focuses the second link's heading when it replaces a Try again and %s", async (...test) => {
      const [, second, title] = test
      const first = held()
      const preview = vi.fn<(init?: RequestInit) => Response | Promise<Response>>(down)
      api({ '/invites/preview': preview, '/bootstrap': NO_ACCESS })
      const { wrapper, router } = await mountAt('/join#one')
      preview.mockReturnValueOnce(first.response)
      preview.mockImplementation(second)
      const again = button(wrapper, 'Try again')
      again.element.focus()
      await again.trigger('click')
      await router.push('/join#two')
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe(title)
      expect(document.activeElement).toBe(wrapper.get('h1').element)
    })
  })

  it('offers the providers again after Not you? Sign out', async () => {
    api({ '/invites/preview': valid, '/bootstrap': NO_ACCESS })
    vi.spyOn(authClient, 'signOut').mockResolvedValue()
    const { wrapper } = await mountAt(`/join#${TOKEN}`)
    await button(wrapper, 'Not you? Sign out').trigger('click')
    await flushPromises()
    expect(button(wrapper, 'Continue with Google')).toBeDefined()
    expect(wrapper.text()).not.toContain('Join team')
  })

  it('offers Try again when it cannot tell whether you are signed in', async () => {
    api({ '/invites/preview': valid, '/bootstrap': () => new Response('<html>', { status: 502 }) })
    const { wrapper } = await mountAt(`/join#${TOKEN}`)
    expect(wrapper.get('[role="alert"]').text()).toContain("Couldn't check this invite link")
    expect(wrapper.text()).not.toContain('Continue with')
  })

  it('offers Try again after a failed join, re-sending the same request', async () => {
    let up = false
    const { fetch, wrapper, router } = await returnFromProvider(() =>
      up
        ? json(200, buildJoin('joined', { teamId: TEST_TEAM_ID }))
        : new Response('<html>', { status: 502 }),
    )
    expect(wrapper.get('[role="alert"]').text()).toContain("Couldn't join Team Thursday")
    up = true
    await wrapper.get('form').trigger('submit')
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(teamRoute()))
    const body = { displayName: 'Mina Torres' }
    expect(joinBodies(fetch)).toEqual([body, body])
  })

  it('asks for the link again if the sign-in never completed', async () => {
    const { wrapper } = await returnFromProvider(() =>
      json(401, { error: { code: 'unauthenticated', message: 'x', requestId: 'r' } }),
    )
    expect(wrapper.get('h1').text()).toBe('Open your invite link again')
  })

  it('asks for the link again when the provider brings back no session', async () => {
    api({ '/invites/preview': valid })
    vi.spyOn(authClient, 'signIn').mockResolvedValue()
    const first = await mountAt(`/join#${TOKEN}`)
    await button(first.wrapper, 'Continue with Google').trigger('click')
    await flushPromises()
    first.wrapper.unmount()
    resetSessionForTests()
    const fetch = api({}) // bootstrap answers 401
    const { wrapper } = await mountAt('/join')
    expect(wrapper.get('h1').text()).toBe('Open your invite link again')
    expect(joinBodies(fetch)).toEqual([])
  })
})

describe('pre-access wordmark', () => {
  it.each([
    ['/privacy', 'Privacy'],
    [`/join#${TOKEN}`, 'Join Team Thursday'],
  ])('is a paragraph on %s, under which the page keeps its own h1', async (path, title) => {
    api({ '/invites/preview': valid })
    const { wrapper } = await mountAt(path)
    expect(wrapper.get('p.mt-wordmark').text()).toBe('MagicTracking')
    expect(wrapper.get('p.mt-wordmark svg').attributes('aria-hidden')).toBe('true')
    expect(wrapper.findAll('h1').map((h) => h.text())).toEqual([title])
  })
})

describe('access required', () => {
  /** `GET /teams` with no teams; `removedFrom` names the team they were removed from, if any. */
  const noTeamsFrom = (removedFrom: string | null) => () =>
    json(
      200,
      buildTeams({
        teams: [],
        removedFrom: removedFrom ? { teamName: removedFrom } : null,
      }),
    )

  it('signs out, clears private state, and goes to login', async () => {
    await readySession()
    const signOut = vi.spyOn(authClient, 'signOut').mockResolvedValue()
    const fetch = api({ '/teams': noTeamsFrom(null) })
    const cleared = vi.fn()
    onClearPrivateState(cleared)
    const { wrapper, router } = await mountAt('/access-required')

    await button(wrapper, 'Sign out').trigger('click')
    await flushPromises()

    expect(signOut).toHaveBeenCalledOnce()
    expect(cleared).toHaveBeenCalledOnce()
    expect(useSession().bootstrap.value).toBeNull()
    expect(router.currentRoute.value.name).toBe('login')
    expect(fetch.mock.calls.map(([url]) => url)).not.toContain(`${API_PREFIX}/access`)
  })

  it('reloads into the app when a team is back', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    api({ '/teams': myTeams })
    const { wrapper } = await mountAt('/access-required')
    expect(assign).toHaveBeenCalledWith('/')
    expect(wrapper.get('[role="status"]').text()).toBe('Checking your access…')
  })

  describe('when the teams list fails', () => {
    const offline = () => Promise.reject(new TypeError('Failed to fetch'))
    const down = () => new Response('<html>', { status: 500 })

    function expectFailure(wrapper: ReturnType<typeof mount>) {
      expect(wrapper.get('h1').text()).toBe("Couldn't load MagicTracking")
      expect(wrapper.get('[role="alert"]').text()).toContain(
        'Check your connection, then try again.',
      )
      expect(wrapper.text()).not.toMatch(/not on (a|the) team|Create a team/)
      expect(button(wrapper, 'Try again')).toBeDefined()
      expect(button(wrapper, 'Sign out')).toBeDefined()
      expect(document.activeElement).toBe(wrapper.get('h1').element)
      expect(document.title).toBe("Couldn't load MagicTracking")
    }

    it.each([
      ['offline', offline],
      ['a 429', () => new Response('slow down', { status: 429 })],
      ['a 500', down],
    ])('says so on %s, without claiming there is no team', async (_what, answer) => {
      api({ '/teams': answer })
      const { wrapper } = await mountAt('/access-required')
      expectFailure(wrapper)
    })

    it('says so when / found no team and only the second read fails', async () => {
      const answers = [noTeamsFrom(null), down]
      api({ '/teams': () => answers.shift()!() })
      const { wrapper, router } = await mountAt('/')
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('access-required'))
      await vi.waitFor(() => expectFailure(wrapper))
    })

    it('reads the list again on Try again: another failure, then no team', async () => {
      const answers = [down, offline, noTeamsFrom(null)]
      api({ '/teams': () => answers.shift()!() })
      const { wrapper } = await mountAt('/access-required')

      await button(wrapper, 'Try again').trigger('click')
      expect(wrapper.get('[role="status"]').text()).toBe('Checking your access…')
      await flushPromises()
      expectFailure(wrapper)

      await button(wrapper, 'Try again').trigger('click')
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe("You're not on a team yet")
      expect(document.activeElement).toBe(wrapper.get('h1').element)
      expect(document.title).toBe('Team access needed · MagicTracking')
    })

    it('keeps its title when Skip to content adds #main, and gives it up to the next page', async () => {
      api({ '/teams': down })
      const { router } = await mountAt('/access-required')
      await router.push('#main')
      await flushPromises()
      expect(document.title).toBe("Couldn't load MagicTracking")
      await router.push('/privacy')
      await flushPromises()
      expect(document.title).toBe('Privacy · MagicTracking')
    })

    it('opens the team that Try again finds', async () => {
      const assign = vi.fn()
      vi.stubGlobal('location', { ...window.location, assign })
      const answers = [down, myTeams]
      api({ '/teams': () => answers.shift()!() })
      const { wrapper } = await mountAt('/access-required')
      expect(assign).not.toHaveBeenCalled()
      await button(wrapper, 'Try again').trigger('click')
      await flushPromises()
      expect(assign).toHaveBeenCalledExactlyOnceWith('/')
    })

    it('goes to sign-in when the answer is that they are signed out', async () => {
      api({ '/teams': () => new Response('<html>', { status: 401 }) })
      const { router } = await mountAt('/access-required')
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'))
    })

    it('leaves them where they went when the answer comes after they left the page', async () => {
      let answer!: (res: Response) => void
      api({ '/teams': () => new Promise<Response>((resolve) => (answer = resolve)) })
      const { router } = await mountAt('/access-required')
      await router.push('/privacy')
      answer(new Response('<html>', { status: 401 }))
      await flushPromises()
      expect(router.currentRoute.value.name).toBe('privacy')
    })
  })

  describe('no team', () => {
    it('offers to create a team or open an invite, and forgets a team just left', async () => {
      leftTeam.value = 'Old Team'
      api({ '/teams': noTeamsFrom(null) })
      const { wrapper, router } = await mountAt('/access-required')

      expect(wrapper.get('h1').text()).toBe("You're not on a team yet")
      expect(wrapper.text()).toContain(
        'Have an invite? Open the link you were sent on this device.',
      )
      expect(wrapper.find('.mt-alert').exists()).toBe(false)
      expect(leftTeam.value).toBeNull()
      const create = wrapper.get('a.mt-button--primary')
      expect(create.text()).toBe('Create a team')
      expect(create.attributes('href')).toBe(router.resolve({ name: 'create-team' }).href)
      expect(button(wrapper, 'Sign out').exists()).toBe(true)
    })

    it('says which team removed them, and nothing about its members', async () => {
      api({ '/teams': noTeamsFrom('Team Thursday') })
      const { wrapper } = await mountAt('/access-required')

      expect(wrapper.get('h1').text()).toBe("You're not on a team yet")
      expect(wrapper.get('p.mt-wordmark').text()).toBe('MagicTracking')
      expect(wrapper.get('.mt-alert__title').text()).toBe(
        'Your access to Team Thursday was removed',
      )
      expect(wrapper.get('.mt-alert').text()).toContain(
        'ask one of its admins to restore your access',
      )
      expect(wrapper.text()).toContain('Create a team')
    })
  })
})

describe('bootstrap gate', () => {
  it('shows only the loading state until the bootstrap settles', async () => {
    let answer!: (res: Response) => void
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((r) => (answer = r))),
    )
    const { wrapper } = await mountAt(teamRoute('/results'), { settle: false })

    expect(wrapper.get('[role="status"]').text()).toBe('Loading your team…')
    expect(wrapper.find('nav').exists()).toBe(false)

    // The guard asks once the page's lazy chunk has loaded.
    await vi.waitFor(() => expect(answer).toBeTypeOf('function'))
    answer(new Response(JSON.stringify(bootstrapFixture), { status: 200 }))
    await vi.waitFor(() => expect(wrapper.find('nav').exists()).toBe(true))
    expect(wrapper.text()).not.toContain('Loading your team…')
  })

  it('offers Try again when the bootstrap fails, and shows it is loading while it retries', async () => {
    const fetch = vi.fn(async () => new Response('down', { status: 502 }))
    vi.stubGlobal('fetch', fetch)
    const { wrapper } = await mountAt(teamRoute('/results'))

    expect(wrapper.get('[role="alert"]').text()).toContain("Couldn't load MagicTracking")
    expect(wrapper.find('nav').exists()).toBe(false)

    let answer!: (res: Response) => void
    fetch.mockReturnValueOnce(new Promise<Response>((r) => (answer = r)))
    await button(wrapper, 'Try again').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="status"]').text()).toBe('Loading your team…')

    fetch.mockResolvedValue(new Response('down', { status: 502 }))
    answer(new Response(JSON.stringify(bootstrapFixture), { status: 200 }))
    await flushPromises()
    // The results page then loads its own data; count only the bootstrap requests.
    const calls = fetch.mock.calls as unknown as [string][]
    expect(calls.filter(([url]) => url === `${TEAM_API}/bootstrap`)).toHaveLength(2)
    expect(wrapper.find('nav').exists()).toBe(true)
  })

  it.each([
    ['filters', '/results?view=team&format=modern'],
    ['hash', '/results?view=team&format=modern#main'],
  ])(
    'keeps the address, %s included, through a Try again that fails and one that works',
    async (_what, path) => {
      let up = false
      const fetch = api({
        '/bootstrap': () =>
          up ? json(200, bootstrapFixture) : new Response('down', { status: 502 }),
      })
      const { wrapper, router } = await mountAt(teamRoute(path))
      const asked = () => fetch.mock.calls.filter(([url]) => url === `${TEAM_API}/bootstrap`).length
      expect(asked()).toBe(1)

      await button(wrapper, 'Try again').trigger('click')
      await flushPromises()
      expect(asked()).toBe(2)
      expect(wrapper.get('[role="alert"]').text()).toContain("Couldn't load MagicTracking")
      expect(router.currentRoute.value.fullPath).toBe(teamRoute(path))

      up = true
      await button(wrapper, 'Try again').trigger('click')
      await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('Results'))
      await flushPromises()
      expect(document.activeElement).toBe(wrapper.get('#main').element)
      expect(router.currentRoute.value.fullPath).toBe(teamRoute(path))
      const summary = fetch.mock.calls.map(([url]) => url).find((url) => url.includes('/summary'))!
      expect(Object.fromEntries(new URL(summary, 'http://x').searchParams)).toEqual({
        view: 'team',
        format: 'modern',
      })
    },
  )

  it('offers Try again when the teams list fails before a team is known, and keeps the address on retry', async () => {
    const address = '/results?view=team&format=modern#main'
    const fetch = vi.fn<(url: string) => Promise<Response>>(
      async () => new Response('down', { status: 502 }),
    )
    vi.stubGlobal('fetch', fetch)
    const { wrapper, router } = await mountAt(address)
    expect(wrapper.get('[role="alert"]').text()).toContain("Couldn't load MagicTracking")

    fetch.mockImplementation(async (url: string) =>
      url === '/api/v1/teams'
        ? myTeams()
        : new Response(JSON.stringify(bootstrapFixture), { status: 200 }),
    )
    await button(wrapper, 'Try again').trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe(teamRoute('/results')))
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe(teamRoute(address))
    expect(wrapper.find('nav').exists()).toBe(true)
  })
})

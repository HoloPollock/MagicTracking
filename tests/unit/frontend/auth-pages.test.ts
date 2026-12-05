// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import App from '../../../src/App.vue'
import {
  onClearPrivateState,
  resetSessionForTests,
  useSession,
} from '../../../src/composables/useSession'
import { authClient } from '../../../src/lib/auth'
import { createAppRouter } from '../../../src/router'
import { installSessionGuards } from '../../../src/router/guards'
import { bootstrapFixture, readySession } from './session-fixture'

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

beforeEach(() => resetSessionForTests())
afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('login', () => {
  it('starts the chosen provider and returns to a safe local path', async () => {
    const signIn = vi.spyOn(authClient, 'signIn').mockReturnValue(new Promise(() => {}))
    const { wrapper } = await mountAt('/login?next=/results')
    expect(wrapper.get('h1').text()).toBe('Sign in')

    await button(wrapper, 'Continue with Google').trigger('click')
    expect(signIn).toHaveBeenCalledWith('google', '/results')

    const [google, discord] = wrapper.findAll('.mt-auth__actions button')
    expect(google!.text()).toBe('Opening Google…')
    expect(google!.attributes('aria-busy')).toBe('true')
    expect(discord!.attributes('aria-disabled')).toBe('true')
    expect(discord!.attributes('disabled')).toBeUndefined()
    await discord!.trigger('click')
    expect(signIn).toHaveBeenCalledOnce()
  })

  it('ignores a return path to another site', async () => {
    const signIn = vi.spyOn(authClient, 'signIn').mockResolvedValue()
    const { wrapper } = await mountAt('/login?next=//evil.example')
    await button(wrapper, 'Continue with Discord').trigger('click')
    expect(signIn).toHaveBeenCalledWith('discord', '/')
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
/** Stubs the API by path; records request bodies so tests can check what was sent. */
function api(routes: Record<string, (init?: RequestInit) => Response>) {
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url, init) => {
    const path = url.replace('/api/v1', '')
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
    expect(buttons[0]!.classes()).toContain('mt-button--primary')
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
    expect(wrapper.text()).toContain('Pick one and stick with it')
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

  it.each(['/join', '/join#'])(
    'asks for the link again with no token at %s (a reload after it left the URL)',
    async (path) => {
      const fetch = api({})
      const { wrapper } = await mountAt(path)
      expect(wrapper.get('h1').text()).toBe('Open your invite link again')
      expect(document.title).toBe('Open your invite link again · MagicTracking')
      expect(fetch.mock.calls.some(([u]) => u.includes('/invites/preview'))).toBe(false)
    },
  )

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
})

describe('access required', () => {
  it('signs out, clears private state, and goes to login', async () => {
    await readySession()
    const signOut = vi.spyOn(authClient, 'signOut').mockResolvedValue()
    api({ '/access': () => json(200, { access: 'none', teamName: null }) })
    const cleared = vi.fn()
    onClearPrivateState(cleared)
    const { wrapper, router } = await mountAt('/access-required')

    await button(wrapper, 'Sign out').trigger('click')
    await flushPromises()

    expect(signOut).toHaveBeenCalledOnce()
    expect(cleared).toHaveBeenCalledOnce()
    expect(useSession().bootstrap.value).toBeNull()
    expect(router.currentRoute.value.name).toBe('login')
  })

  it('names the team when an admin removed access', async () => {
    await readySession()
    api({ '/access': () => json(200, { access: 'removed', teamName: 'Team Thursday' }) })
    const { wrapper } = await mountAt('/access-required')
    expect(wrapper.get('h1').text()).toBe('Your team access was removed')
    expect(wrapper.text()).toContain('An admin removed you from Team Thursday.')
  })

  it.each([
    ['never joined', () => json(200, { access: 'none', teamName: null })],
    ['the check fails', () => new Response('<html>', { status: 502 })],
  ])('keeps the not-on-the-team copy when %s', async (_case, answer) => {
    await readySession()
    api({ '/access': answer })
    const { wrapper } = await mountAt('/access-required')
    expect(wrapper.get('h1').text()).toBe("You're not on the team yet")
  })
})

describe('bootstrap gate', () => {
  it('shows only the loading state until the bootstrap settles', async () => {
    let answer!: (res: Response) => void
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((r) => (answer = r))),
    )
    const { wrapper } = await mountAt('/results', { settle: false })

    expect(wrapper.get('[role="status"]').text()).toBe('Loading your team…')
    expect(wrapper.find('nav').exists()).toBe(false)

    answer(new Response(JSON.stringify(bootstrapFixture), { status: 200 }))
    await vi.waitFor(() => expect(wrapper.find('nav').exists()).toBe(true))
    expect(wrapper.text()).not.toContain('Loading your team…')
  })

  it('offers Try again when the bootstrap fails, and retries', async () => {
    const fetch = vi.fn(async () => new Response('down', { status: 502 }))
    vi.stubGlobal('fetch', fetch)
    const { wrapper } = await mountAt('/results')

    expect(wrapper.get('[role="alert"]').text()).toContain("Couldn't load MagicTracking")
    expect(wrapper.find('nav').exists()).toBe(false)

    fetch.mockResolvedValue(new Response(JSON.stringify(bootstrapFixture), { status: 200 }))
    await button(wrapper, 'Try again').trigger('click')
    await flushPromises()
    // The results page then loads its own data; count only the bootstrap requests.
    const calls = fetch.mock.calls as unknown as [string][]
    expect(calls.filter(([url]) => url === '/api/v1/bootstrap')).toHaveLength(2)
    expect(wrapper.find('nav').exists()).toBe(true)
  })
})

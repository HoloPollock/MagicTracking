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
  const wrapper = mount(App, { global: { plugins: [router] } })
  const navigation = router.push(path)
  if (settle) await navigation
  await flushPromises()
  return { wrapper, router }
}

const button = (wrapper: ReturnType<typeof mount>, text: string) =>
  wrapper.findAll('button').find((b) => b.text() === text)!

beforeEach(() => resetSessionForTests())
afterEach(() => {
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

describe('join', () => {
  it('takes the invite token out of the URL and never renders it', async () => {
    const { wrapper, router } = await mountAt('/join/secret-token-123')

    expect(router.currentRoute.value.path).toBe('/join')
    expect(wrapper.html()).not.toContain('secret-token-123')
    expect(wrapper.get('h1').text()).toBe('Join your team')
  })

  it('says sign-in did not finish when the provider flow cannot start', async () => {
    vi.spyOn(authClient, 'signIn').mockRejectedValue(new Error('down'))
    const { wrapper } = await mountAt('/join/tok')
    await button(wrapper, 'Continue with Discord').trigger('click')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain("Sign-in didn't finish")
  })
})

describe('access required', () => {
  it('signs out, clears private state, and goes to login', async () => {
    await readySession()
    const signOut = vi.spyOn(authClient, 'signOut').mockResolvedValue()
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
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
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
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(wrapper.find('nav').exists()).toBe(true)
  })
})

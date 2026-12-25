// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import App from '../../../src/App.vue'
import { onClearPrivateState, resetSessionForTests } from '../../../src/composables/useSession'
import { authClient } from '../../../src/lib/auth'
import { createAppRouter } from '../../../src/router'
import { installSessionGuards } from '../../../src/router/guards'
import { API_PREFIX, bootstrapFixture, TEST_TEAM_ID } from './session-fixture'
import { buildTeam, buildTeams } from '../../builders/teams'

const OTHER = '00000000-0000-4000-8000-0000000000bb'
const TEAM_B = { teamId: OTHER, name: 'Team B' }
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const apiError = (status: number, code: string) =>
  json(status, { error: { code, message: 'x', requestId: 'r' } })

const listing = (teams: { teamId: string; name: string }[], removedFrom?: string) =>
  json(
    200,
    buildTeams({
      teams: teams.map((t) => buildTeam({ ...t, role: 'admin' })),
      removedFrom: removedFrom ? { teamName: removedFrom } : null,
    }),
  )

/** Opens a page of the test team, whose bootstrap answers `boot`; `GET /teams` answers `list()`. */
async function openTeam(
  boot: Response | (() => Response),
  list: () => Response | Promise<Response>,
  { page = '/results', data }: { page?: string; data?: () => Response } = {},
) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.replace(API_PREFIX, '') === '/teams') return list()
      if (data && !url.endsWith('/bootstrap')) return data()
      return typeof boot === 'function' ? boot() : boot.clone()
    }),
  )
  const router = createAppRouter(createMemoryHistory())
  installSessionGuards(router)
  await router.push(`/t/${TEST_TEAM_ID}${page}`)
  const wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body })
  await flushPromises()
  return wrapper
}

enableAutoUnmount(afterEach)
beforeEach(() => resetSessionForTests())
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('a team URL that failed', () => {
  it("says a 404 team can't be found and links each of the viewer's teams", async () => {
    const w = await openTeam(apiError(404, 'not_found'), () => listing([TEAM_B]))
    expect(w.get('h1').text()).toBe("We can't find that team")
    expect(w.text()).toContain('Check the address, or go to one of your teams.')
    const link = w.get('.team-list a')
    expect(link.attributes('href')).toBe(`/t/${OTHER}`)
    expect(link.text()).toContain('Team B')
    expect(link.text()).toContain('Admin')
    expect(w.find('nav').exists()).toBe(false) // no app shell for a team that isn't loaded
  })

  it('says access was removed, without linking the removed team itself', async () => {
    const w = await openTeam(apiError(403, 'access_removed'), () =>
      listing([{ teamId: TEST_TEAM_ID, name: 'Test Team' }, TEAM_B]),
    )
    expect(w.get('h1').text()).toBe("You're no longer on this team")
    expect(w.text()).toContain('ask one of its admins to restore your access')
    expect(w.findAll('.team-list a').map((a) => a.attributes('href'))).toEqual([`/t/${OTHER}`])
  })

  it.each([
    ['a team that is not theirs', apiError(404, 'not_found'), undefined],
    ['a team they were removed from', apiError(403, 'access_removed'), 'Team Thursday'],
  ])('with no other team, takes %s to the no-team page', async (_what, boot, removedFrom) => {
    const w = await openTeam(boot, () => listing([], removedFrom))
    await vi.waitFor(() => expect(w.get('h1').text()).toBe("You're not on a team yet"))
    expect(w.vm.$router.currentRoute.value.name).toBe('access-required')
    expect(w.get('main a[href="/teams/new"]').text()).toBe('Create a team')
    expect(w.text().includes('Your access to Team Thursday was removed')).toBe(!!removedFrom)
    await vi.waitFor(() => expect(document.activeElement).toBe(w.get('h1').element))
    expect(document.title).toBe('Team access needed · MagicTracking')
  })

  describe('when the list names only the team that failed', () => {
    const onlyThis = () => listing([{ teamId: TEST_TEAM_ID, name: 'Test Team' }])

    it.each([
      [404, 'not_found', "We can't find that team"],
      [403, 'access_removed', "You're no longer on this team"],
    ])(
      'on a %i, asks for the team once more, then stays with Sign out',
      async (status, code, title) => {
        const boot = vi.fn(() => apiError(status, code))
        const list = vi.fn(onlyThis)
        const w = await openTeam(boot, list)
        await vi.waitFor(() => expect(w.get('main button').text()).toBe('Sign out'))
        expect(w.get('h1').text()).toBe(title)
        expect(w.vm.$router.currentRoute.value.fullPath).toBe(`/t/${TEST_TEAM_ID}/results`)
        expect(boot).toHaveBeenCalledTimes(2)
        expect(list).toHaveBeenCalledOnce()
        expect(document.activeElement?.id).toBe('main')
      },
    )

    it('opens the page they asked for when an admin has just restored access', async () => {
      let restored = false
      const w = await openTeam(
        () => (restored ? json(200, bootstrapFixture) : apiError(403, 'access_removed')),
        () => {
          restored = true
          return onlyThis()
        },
        { page: '/results?format=modern#x' },
      )
      await vi.waitFor(() => expect(w.find('nav').exists()).toBe(true))
      expect(w.text()).not.toContain("You're no longer on this team")
      expect(w.vm.$router.currentRoute.value.fullPath).toBe(
        `/t/${TEST_TEAM_ID}/results?format=modern#x`,
      )
      expect(document.title).toBe('Results · MagicTracking')
      await vi.waitFor(() => expect(document.activeElement?.id).toBe('main'))
    })
  })

  it('stops when the team opens but its data keeps answering that access was removed', async () => {
    const boot = vi.fn(() => {
      if (boot.mock.calls.length > 5) throw new Error('still looping') // fails instead of hanging
      return json(200, bootstrapFixture)
    })
    const list = vi.fn(() => listing([{ teamId: TEST_TEAM_ID, name: 'Test Team' }]))
    const w = await openTeam(boot, list, { data: () => apiError(403, 'access_removed') })
    await vi.waitFor(() => expect(w.find('main button').text()).toBe('Sign out'))
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(w.get('h1').text()).toBe("You're no longer on this team")
    expect(boot).toHaveBeenCalledTimes(2)
  })

  it('lets the viewer go where they are heading when the teams list answers on the way', async () => {
    let answer!: (r: Response) => void
    const w = await openTeam(
      apiError(404, 'not_found'),
      () => new Promise<Response>((resolve) => (answer = resolve)),
    )
    let arrive!: () => void
    w.vm.$router.beforeResolve(() => new Promise<void>((resolve) => (arrive = resolve)))
    const going = w.vm.$router.push('/privacy')
    await vi.waitFor(() => expect(arrive).toBeDefined())
    answer(listing([]))
    await flushPromises()
    arrive()
    await going
    expect(w.vm.$router.currentRoute.value.name).toBe('privacy')
  })

  it.each([
    [404, 'not_found', "We can't find that team"],
    [403, 'access_removed', "You're no longer on this team"],
  ])(
    "on a %i, stays and offers Sign out when the teams list can't load",
    async (status, code, title) => {
      const w = await openTeam(apiError(status, code), () => apiError(500, 'internal'))
      expect(w.get('h1').text()).toBe(title)
      expect(w.text()).not.toContain('not on a team')
      expect(w.get('main button').text()).toBe('Sign out')
    },
  )

  it('signs out and goes to sign-in from the Sign out button', async () => {
    const w = await openTeam(apiError(404, 'not_found'), () => apiError(500, 'internal'))
    const signOut = vi.spyOn(authClient, 'signOut').mockResolvedValue()
    const cleared = vi.fn()
    const stop = onClearPrivateState(cleared)
    await w.get('main button').trigger('click')
    await flushPromises()
    stop()
    expect(signOut).toHaveBeenCalledOnce()
    expect(cleared).toHaveBeenCalled()
    expect(w.vm.$router.currentRoute.value.name).toBe('login')
  })

  it('shows no Sign out when there are other teams to go to', async () => {
    const w = await openTeam(apiError(404, 'not_found'), () => listing([TEAM_B]))
    expect(w.find('main button').exists()).toBe(false)
  })

  it('puts focus at the start of the page when it replaces the app', async () => {
    await openTeam(apiError(404, 'not_found'), () => listing([TEAM_B]))
    expect(document.activeElement?.id).toBe('main')
  })
})

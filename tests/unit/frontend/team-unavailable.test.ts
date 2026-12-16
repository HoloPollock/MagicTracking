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

const OTHER = '00000000-0000-4000-8000-0000000000bb'
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const apiError = (status: number, code: string) =>
  json(status, { error: { code, message: 'x', requestId: 'r' } })

/** Opens a page of the test team, whose bootstrap answers `boot`; `GET /teams` lists `teams`. */
async function openTeam(boot: Response, teams: { teamId: string; name: string }[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url.replace(API_PREFIX, '') === '/teams'
        ? json(200, {
            teams: teams.map((t) => ({ ...t, role: 'admin', displayName: 'Sam' })),
            flags: bootstrapFixture.flags,
          })
        : boot,
    ),
  )
  const router = createAppRouter(createMemoryHistory())
  installSessionGuards(router)
  await router.push(`/t/${TEST_TEAM_ID}/results`)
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
    const w = await openTeam(apiError(404, 'not_found'), [{ teamId: OTHER, name: 'Team B' }])
    expect(w.get('h1').text()).toBe("We can't find that team")
    expect(w.text()).toContain('Check the address, or go to one of your teams.')
    const link = w.get('.team-list a')
    expect(link.attributes('href')).toBe(`/t/${OTHER}`)
    expect(link.text()).toContain('Team B')
    expect(link.text()).toContain('Admin')
    expect(w.find('nav').exists()).toBe(false) // no app shell for a team that isn't loaded
  })

  it('says access was removed, without linking the removed team itself', async () => {
    const w = await openTeam(apiError(403, 'access_removed'), [
      { teamId: TEST_TEAM_ID, name: 'Test Team' },
      { teamId: OTHER, name: 'Team B' },
    ])
    expect(w.get('h1').text()).toBe("You're no longer on this team")
    expect(w.text()).toContain('ask one of its admins to restore your access')
    expect(w.findAll('.team-list a').map((a) => a.attributes('href'))).toEqual([`/t/${OTHER}`])
  })

  it('offers Sign out instead of a team list when there is no other team', async () => {
    const w = await openTeam(apiError(403, 'access_removed'), [])
    expect(w.get('h1').text()).toBe("You're no longer on this team")
    expect(w.find('.team-list').exists()).toBe(false)
    expect(w.get('main button').text()).toBe('Sign out')
  })

  it("offers Sign out on a 404 when the teams list can't load", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.replace(API_PREFIX, '') === '/teams'
          ? apiError(500, 'internal')
          : apiError(404, 'not_found'),
      ),
    )
    const router = createAppRouter(createMemoryHistory())
    installSessionGuards(router)
    await router.push(`/t/${TEST_TEAM_ID}/results`)
    const w = mount(App, { global: { plugins: [router] }, attachTo: document.body })
    await flushPromises()
    expect(w.get('h1').text()).toBe("We can't find that team")
    expect(w.get('main button').text()).toBe('Sign out')
  })

  it('signs out and goes to sign-in from the Sign out button', async () => {
    const w = await openTeam(apiError(404, 'not_found'), [])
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
    const w = await openTeam(apiError(404, 'not_found'), [{ teamId: OTHER, name: 'Team B' }])
    expect(w.find('main button').exists()).toBe(false)
  })

  it('puts focus at the start of the page when it replaces the app', async () => {
    await openTeam(apiError(404, 'not_found'), [])
    expect(document.activeElement?.id).toBe('main')
  })
})

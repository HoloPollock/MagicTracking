// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import App from '../../../src/App.vue'
import { SAVE_TIMEOUT_MS } from '../../../src/composables/useMatchDraft'
import { rememberDeck } from '../../../src/composables/useRememberedDeck'
import { apiRequest } from '../../../src/lib/api'
import { createAppRouter } from '../../../src/router'
import { z } from 'zod'
import {
  bootstrapFixture,
  readySession,
  stallRequests,
  TEST_TEAM_ID,
  teamRoute,
} from './session-fixture'
import { buildTeam, buildTeams } from '../../builders/teams'

const OTHER = '00000000-0000-4000-8000-0000000000bb'
const THIRD = '00000000-0000-4000-8000-0000000000cc'
const teams = [
  buildTeam({ teamId: TEST_TEAM_ID, role: 'admin' }),
  buildTeam({ teamId: OTHER, name: 'Friday Testing' }),
  buildTeam({
    teamId: THIRD,
    name: 'Pauper league with the office crew',
    role: 'team_sharer',
    displayName: 'S',
  }),
]

/** Mounts the app at a page of the test team. */
async function mountAt(path: string, list = () => Response.json(buildTeams({ teams }))) {
  await readySession()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url === '/api/v1/teams' ? list() : new Response(null, { status: 503 }),
    ),
  )
  const router = createAppRouter(createMemoryHistory())
  await router.push(teamRoute(path))
  await router.isReady()
  const wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body })
  await flushPromises()
  return Object.assign(wrapper, { router })
}

afterEach(() => {
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('team switcher (#456)', () => {
  it('is absent when the teams list fails: the sidebar keeps the plain team name', async () => {
    const w = await mountAt('/', () => new Response(null, { status: 503 }))
    expect(w.find('.team-switch').exists()).toBe(false)
    expect(w.get('.sidebar__brand').text()).toContain('Test Team')
    await w.get('button[aria-controls="more-menu"]').trigger('click')
    expect(w.get('#more-menu').find('.team-switch').exists()).toBe(false)
  })

  it('lists every team, marks the current one, and focuses it', async () => {
    const w = await mountAt('/results')
    const trigger = w.get('.sidebar .team-switch')
    expect(trigger.text().replace(/\s+/g, ' ')).toBe('Current team Test Team')
    expect(trigger.attributes('aria-haspopup')).toBe('dialog')
    expect(trigger.attributes('aria-expanded')).toBe('false')
    await trigger.trigger('click')
    expect(trigger.attributes('aria-expanded')).toBe('true')

    const dialog = w.get('dialog')
    expect(dialog.get('h2').text()).toBe('Your teams')
    const links = dialog.findAll('.ts-team')
    expect(links.map((l) => l.get('.ts-team__name').text())).toEqual(teams.map((t) => t.name))
    const current = dialog.findAll('[aria-current="true"]')
    expect(current).toHaveLength(1)
    expect(current[0]!.text()).toContain('Admin · current team')
    expect(document.activeElement).toBe(current[0]!.element)
    // Another team opens the same page there; "Create a team" is last.
    expect(links[1]!.attributes('href')).toBe(`/t/${OTHER}/results`)
    expect(links[2]!.text()).toContain('Team sharer')
    expect(dialog.get('.ts-footer a').attributes('href')).toBe('/teams/new')
  })

  it("opens another team's Seasons from Seasons", async () => {
    const w = await mountAt('/seasons')
    await w.get('.sidebar .team-switch').trigger('click')
    expect(w.get('dialog').findAll('.ts-team')[1]!.attributes('href')).toBe(`/t/${OTHER}/seasons`)
  })

  it("opens another team's Log from a page that holds one team's record", async () => {
    const w = await mountAt('/matches/m1')
    await w.get('.sidebar .team-switch').trigger('click')
    expect(w.get('dialog').findAll('.ts-team')[1]!.attributes('href')).toBe(`/t/${OTHER}`)
  })

  it('the current team and the close button just close it, focus back on the trigger', async () => {
    const w = await mountAt('/')
    const trigger = w.get('.sidebar .team-switch')
    await trigger.trigger('click')
    await w.get('dialog [aria-current="true"]').trigger('click')
    await flushPromises()
    expect(w.find('dialog').exists()).toBe(false)
    expect(w.router.currentRoute.value.fullPath).toBe(teamRoute('/'))
    expect(document.activeElement).toBe(trigger.element)

    await trigger.trigger('click')
    await w.get('dialog button[aria-label="Close"]').trigger('click')
    await flushPromises()
    expect(w.find('dialog').exists()).toBe(false)
    expect(document.activeElement).toBe(trigger.element)
  })

  it('is the first row of the mobile More menu, and closes the menu when opened', async () => {
    const w = await mountAt('/')
    const more = w.get('button[aria-controls="more-menu"]')
    await more.trigger('click')
    const row = w.get('#more-menu li:first-child .team-switch')
    expect(row.text().replace(/\s+/g, ' ')).toBe('Current team Test Team')
    await row.trigger('click')
    expect(w.find('#more-menu').exists()).toBe(false)
    expect(w.find('dialog').exists()).toBe(true)
    await w.get('dialog button[aria-label="Close"]').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(more.element)
  })

  it('is unavailable while a write is pending, and says why', async () => {
    const w = await mountAt('/')
    let settle!: (r: Response) => void
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (settle = resolve))),
    )
    const write = apiRequest('/x', { method: 'POST', schema: z.unknown() }).catch(() => undefined)
    await flushPromises()

    const trigger = w.get('.sidebar .team-switch')
    expect(trigger.attributes('aria-disabled')).toBe('true')
    const help = w.get(`#${trigger.attributes('aria-describedby')}`)
    expect(help.text()).toBe('Wait for the save to finish to switch teams.')
    await trigger.trigger('click')
    expect(w.find('dialog').exists()).toBe(false)

    settle(Response.json({}))
    await write
    await flushPromises()
    expect(trigger.attributes('aria-disabled')).toBeUndefined()
    expect(trigger.attributes('aria-describedby')).toBeUndefined()
    await trigger.trigger('click')
    expect(w.find('dialog').exists()).toBe(true)
  })

  it('is available again, with no error, once an unanswered remembered-deck save times out', async () => {
    const w = await mountAt('/')
    const { silent, expire } = stallRequests(SAVE_TIMEOUT_MS)
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => silent(init)),
    )
    rememberDeck(bootstrapFixture, 'd1')
    await flushPromises()
    const trigger = w.get('.sidebar .team-switch')
    expect(trigger.attributes('aria-disabled')).toBe('true')

    expire()
    await flushPromises()
    expect(trigger.attributes('aria-disabled')).toBeUndefined()
    expect(w.find('[role="alert"]').exists()).toBe(false)
  })
})

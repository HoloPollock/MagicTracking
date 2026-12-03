// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { BootstrapResponse } from '../../../shared/contracts/bootstrap'
import type { Deck } from '../../../shared/contracts/decks'
import { loadSession, resetSessionForTests } from '../../../src/composables/useSession'
import LoggerPage from '../../../src/pages/LoggerPage.vue'
import { bootstrapFixture } from './session-fixture'

const deck: Deck = {
  id: 'd1',
  name: 'Rakdos Midrange',
  format: 'pioneer',
  archetype: { id: 'a0', displayName: 'Rakdos Midrange' },
  owner: { membershipId: bootstrapFixture.viewer.membershipId, displayName: 'Sam' },
  archivedAt: null,
  hasMatches: true,
  version: 1,
}
const savedMatch = {
  id: 'm1',
  reporter: { membershipId: 'p1', displayName: 'Sam' },
  deck: { id: 'd1', name: 'Rakdos Midrange' },
  format: 'pioneer',
  ownArchetype: { id: 'a0', displayName: 'Rakdos Midrange' },
  opponent: { kind: 'unknown' },
  mode: 'games',
  games: ['W', 'L', 'W'],
  outcome: 'W',
  note: null,
  loggedAt: '2026-12-03T06:00:00Z',
  updatedAt: '2026-12-03T06:00:00Z',
  version: 0,
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

async function setup(
  boot: Partial<BootstrapResponse>,
  onSave: () => Response = () => json(201, savedMatch),
) {
  resetSessionForTests()
  localStorage.clear()
  const fetch = vi.fn(async (url: string) =>
    url.endsWith('/bootstrap')
      ? json(200, { ...bootstrapFixture, ...boot })
      : url.endsWith('/matches')
        ? onSave()
        : new Response(null, { status: 204 }),
  )
  vi.stubGlobal('fetch', fetch)
  await loadSession()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: LoggerPage },
      { path: '/:p(.*)*', component: { template: '<p>elsewhere</p>' } },
    ],
  })
  await router.push('/')
  const wrapper = mount(
    { template: '<RouterView />' },
    { global: { plugins: [router] }, attachTo: document.body },
  )
  await flushPromises()
  const button = (name: string) => wrapper.findAll('button').find((b) => b.text().startsWith(name))!
  return { wrapper, router, fetch, button }
}

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})
const confirm = vi.fn(() => true)
beforeEach(() => {
  confirm.mockReturnValue(true)
  vi.stubGlobal('confirm', confirm)
})
afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('logger page', () => {
  it('asks for a first deck when there are none, with no Save button', async () => {
    const { wrapper } = await setup({ decks: [] })
    expect(wrapper.text()).toContain('Add a deck to start logging')
    expect(wrapper.get('a[href="/decks"]').text()).toBe('Create a deck')
    expect(wrapper.find('button[type="submit"]').exists()).toBe(false)
  })

  it('preselects the remembered deck', async () => {
    const { wrapper } = await setup({ decks: [deck], rememberedDeckId: 'd1' })
    expect(wrapper.get('#deck-value').text()).toContain('Rakdos Midrange')
  })

  it('asks for a deck when the remembered one is archived', async () => {
    const archived = { ...deck, id: 'd9', archivedAt: '2026-12-01T00:00:00Z' }
    const { wrapper } = await setup({ decks: [deck, archived], rememberedDeckId: 'd9' })
    expect(wrapper.get('#deck-value').text()).toContain('Your last deck was archived.')
  })

  it('refuses an incomplete entry with a summary and field errors, focusing the first', async () => {
    const { wrapper, fetch } = await setup({ decks: [deck], rememberedDeckId: 'd1' })
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain('Almost there')
    expect(wrapper.get('#opp-error').text()).toBe(
      "Choose the opponent's archetype, or mark it as Unknown.",
    )
    expect(wrapper.text()).toContain('Enter at least one game result, or switch to Match only.')
    expect(document.activeElement?.id).toBe('opp-input')
    expect(fetch.mock.calls.filter(([u]) => String(u).endsWith('/matches'))).toHaveLength(0)
  })

  it('saves, confirms with the server result, keeps the deck, and clears the rest', async () => {
    const { wrapper, button } = await setup({ decks: [deck], rememberedDeckId: 'd1' })
    await button("Don't know?").trigger('click')
    for (const r of ['Win', 'Loss', 'Win']) await button(r).trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('[role="status"]').text()).toContain('Saved: Win 2–1 vs Unknown')
    expect(wrapper.get('#deck-value').text()).toContain('Rakdos Midrange')
    expect(wrapper.find('.mt-selection').exists()).toBe(false)
    expect(wrapper.text()).toContain("Tap game 1's result")
    expect(document.activeElement?.id).toBe('opp-input')
  })

  it('keeps the entry when saving fails and offers Try again', async () => {
    const { wrapper, button } = await setup({ decks: [deck], rememberedDeckId: 'd1' }, () => {
      throw new TypeError('offline')
    })
    await button("Don't know?").trigger('click')
    await button('Win').trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain("Couldn't save the match")
    expect(wrapper.get('button[type="submit"]').text()).toBe('Try again')
    expect(wrapper.get('.mt-selection').text()).toBe('Unknown archetype')
  })

  it('asks before leaving a non-empty draft', async () => {
    const { router, button } = await setup({ decks: [deck], rememberedDeckId: 'd1' })
    await button('Win').trigger('click')
    confirm.mockReturnValue(false)
    await router.push('/results')
    expect(confirm).toHaveBeenCalledWith('Leave without saving this match?')
    expect(router.currentRoute.value.path).toBe('/')
  })
})

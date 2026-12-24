// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { TeamDeck } from '../../../shared/contracts/decks'
import { CONNECTION_TEXT, SERVER_TEXT } from '../../../src/lib/errorText'
import DecksPage from '../../../src/pages/DecksPage.vue'
import {
  bootstrapFixture,
  readySession,
  TEAM_API,
  teamRoute,
  teamTestRoutes,
  TEAM_ROUTE,
} from './session-fixture'

const me = bootstrapFixture.viewer.membershipId
const deck = (id: string, over: Partial<TeamDeck> = {}): TeamDeck => ({
  id,
  name: `Deck ${id}`,
  format: 'pioneer',
  archetype: { id: 'a1', displayName: 'Rakdos Midrange' },
  owner: { membershipId: me, displayName: 'Sam', formerMember: false },
  archivedAt: null,
  hasMatches: false,
  matchCount: 0,
  version: 1,
  ...over,
})
const teammate = (id: string, formerMember = false) =>
  deck(id, { owner: { membershipId: 'm-priya', displayName: 'Priya', formerMember } })
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

async function setup(list: TeamDeck[] | ((init?: RequestInit) => Response)) {
  await readySession()
  const fetch = vi.fn(async (_url: string, init?: RequestInit) =>
    typeof list === 'function'
      ? list(init)
      : init?.method === 'PATCH'
        ? json(200, { ...deck('x'), owner: { membershipId: me, displayName: 'Sam' } })
        : json(200, { decks: list }),
  )
  vi.stubGlobal('fetch', fetch)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: teamTestRoutes({ decks: DecksPage }),
  })
  await router.push(teamRoute('/decks'))
  const wrapper = mount(
    { template: '<RouterView />' },
    { global: { plugins: [router] }, attachTo: document.body },
  )
  await flushPromises()
  return { wrapper, fetch }
}
afterEach(() => {
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

describe('decks page', () => {
  it('lists own decks as edit links and teammates’ decks read-only, marking former members', async () => {
    const { wrapper } = await setup([
      deck('1', { hasMatches: true, matchCount: 14 }),
      deck('2'),
      deck('5', { hasMatches: true, matchCount: 1 }),
      teammate('3'),
      teammate('4', true),
    ])
    expect(wrapper.get('#h-own').text()).toBe('My decks · 3 active')
    const links = wrapper.findAll('#h-own ~ .dk-list a')
    // The link's name is its text, so voice control matches the words on it (WCAG 2.5.3), and
    // nothing repeats them (#609).
    expect(links.map((a) => a.text().replace(/\s+/g, ' '))).toEqual([
      'Deck 1 Pioneer Rakdos Midrange · 14 matches Edit',
      'Deck 2 Pioneer Rakdos Midrange · No matches yet Edit',
      'Deck 5 Pioneer Rakdos Midrange · 1 match Edit',
    ])
    for (const link of links) {
      for (const attribute of ['aria-label', 'aria-labelledby', 'aria-describedby'])
        expect(link.attributes(attribute)).toBeUndefined()
      expect(link.find('span[aria-hidden]').exists()).toBe(false)
    }
    expect(links[0]!.attributes('href')).toBe(`${TEAM_ROUTE}/decks?edit=1`)

    const team = wrapper.get('[aria-labelledby="h-team"]')
    expect(team.findAll('a, button')).toHaveLength(0)
    expect(team.text()).toContain("Teammates' decks are read-only.")
    expect(team.findAll('.mt-badge').map((b) => b.text())).toContain('Former member')
  })

  it('hides teammates’ archived decks and puts mine behind a disclosure with Unarchive', async () => {
    const archivedAt = '2026-12-01T00:00:00Z'
    const { wrapper, fetch } = await setup([
      deck('1'),
      deck('2', { archivedAt, version: 4 }),
      teammate('3', false),
      deck('9', {
        archivedAt,
        owner: { membershipId: 'm-priya', displayName: 'Priya', formerMember: false },
      }),
    ])
    expect(wrapper.text()).not.toContain('Deck 9')
    const toggle = wrapper.get('button.mt-disclosure')
    expect(toggle.text()).toContain('Archived decks (1)')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')

    await wrapper.get('[aria-label="Unarchive Deck 2"]').trigger('click')
    await flushPromises()
    const patch = fetch.mock.calls.find(([, i]) => i?.method === 'PATCH')!
    expect(patch[0]).toBe(`${TEAM_API}/decks/2`)
    expect(JSON.parse(patch[1]!.body as string)).toEqual({ archived: false, version: 4 })
  })

  it('moves focus to My decks once the last archived deck is unarchived', async () => {
    let restored = false
    const { wrapper } = await setup((init) => {
      if (init?.method === 'PATCH') {
        const { matchCount, ...plain } = deck('2')
        void matchCount
        return json(200, { ...plain, owner: { membershipId: me, displayName: 'Sam' } })
      }
      if (restored) return json(200, { decks: [deck('2', { version: 5 })] })
      return json(200, { decks: [deck('2', { archivedAt: '2026-12-01T00:00:00Z', version: 4 })] })
    })
    await wrapper.get('button.mt-disclosure').trigger('click')
    restored = true
    await wrapper.get('[aria-label="Unarchive Deck 2"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('button.mt-disclosure').exists()).toBe(false)
    expect(document.activeElement?.id).toBe('h-own')
  })

  it('explains a stale unarchive and offers a reload', async () => {
    let calls = 0
    const archived = deck('2', { archivedAt: '2026-12-01T00:00:00Z', version: 4 })
    const { wrapper } = await setup(() =>
      calls++ === 1
        ? json(409, { error: { code: 'stale_edit', message: 'x', requestId: 'r' } })
        : json(200, { decks: [archived] }),
    )
    await wrapper.get('button.mt-disclosure').trigger('click')
    await wrapper.get('[aria-label="Unarchive Deck 2"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('changed somewhere else')
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('blames the connection, not a stale deck, when the next unarchive is lost (#579)', async () => {
    const archivedAt = '2026-12-01T00:00:00Z'
    const answers = [
      () => json(409, { error: { code: 'stale_edit', message: 'x', requestId: 'r' } }),
      () => {
        throw new TypeError('Failed to fetch')
      },
    ]
    const { wrapper } = await setup((init) =>
      init?.method === 'PATCH'
        ? answers.shift()!()
        : json(200, { decks: [deck('2', { archivedAt }), deck('3', { archivedAt })] }),
    )
    await wrapper.get('button.mt-disclosure').trigger('click')
    await wrapper.get('[aria-label="Unarchive Deck 2"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('“Deck 2” changed somewhere else')
    expect(wrapper.get('[role="alert"] button').text()).toContain('Reload')

    await wrapper.get('[aria-label="Unarchive Deck 3"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain(CONNECTION_TEXT)
    expect(wrapper.get('[role="alert"]').text()).not.toContain('changed somewhere else')
  })

  it('leaves focus alone on a plain visit', async () => {
    const { wrapper } = await setup([deck('2', { archivedAt: '2026-12-01T00:00:00Z' })])
    expect(wrapper.find('button.mt-disclosure').exists()).toBe(true) // the list has loaded
    expect(document.activeElement).toBe(document.body)
  })

  it('shows the fixed server text, never the raw message, when unarchiving fails', async () => {
    const archived = deck('2', { archivedAt: '2026-12-01T00:00:00Z', version: 4 })
    const { wrapper } = await setup((init) =>
      init?.method === 'PATCH'
        ? json(500, { error: { code: 'internal', message: 'boom', requestId: 'r' } })
        : json(200, { decks: [archived] }),
    )
    await wrapper.get('button.mt-disclosure').trigger('click')
    await wrapper.get('[aria-label="Unarchive Deck 2"]').trigger('click')
    await flushPromises()
    const alert = wrapper.get('[role="alert"]').text()
    expect(alert).toContain(SERVER_TEXT)
    expect(alert).not.toContain('boom')
  })

  it('invites a first deck when I have none, and still shows the team', async () => {
    const { wrapper } = await setup([teammate('3')])
    // Guidance is plain text, not an alert, and its title isn't a heading (#632).
    const hint = wrapper.get('#h-own ~ .mt-hint')
    expect(hint.get('p.mt-hint__title').text()).toBe('Add a deck to start logging')
    expect(hint.element.closest('[role="status"], [role="alert"], [aria-live]')).toBeNull()
    expect(wrapper.find('.mt-alert').exists()).toBe(false)
    expect(wrapper.get('#h-team').text()).toBe('Team decks · 1')
  })

  const archivedAt = '2026-12-01T00:00:00Z'
  it.each([
    ['under the hint with no decks', [], '[aria-labelledby="h-own"]'],
    [
      'under the hint with only archived decks',
      [deck('1', { archivedAt })],
      '[aria-labelledby="h-own"]',
    ],
    ['in the header with an active deck', [deck('1')], '.dk-head'],
  ])('shows one New deck button, %s (#632)', async (_, list, place) => {
    const { wrapper } = await setup([...list, teammate('3')])
    const buttons = wrapper.findAll(`a[href="${TEAM_ROUTE}/decks?new=1"]`)
    expect(buttons).toHaveLength(1)
    expect(buttons[0]!.element.closest(place)).not.toBeNull()
  })

  it('searches across both lists once there are more than 10 decks', async () => {
    const list = [
      ...Array.from({ length: 6 }, (_, i) => deck(`m${i}`)),
      deck('boros', { name: 'Boros Convoke' }),
      ...Array.from({ length: 4 }, (_, i) => teammate(`t${i}`)),
    ]
    const { wrapper } = await setup(list)
    const search = wrapper.get('input[type="search"]')
    expect(search.attributes('placeholder')).toBe('Search decks, archetypes, players')
    await search.setValue('boros')
    expect(wrapper.get('#deck-search-status').text()).toBe('1 of 11 decks match “boros”')
    expect(wrapper.get('#h-own').text()).toBe('My decks · matching active')
    expect(wrapper.get('#h-team').text()).toBe('Team decks · 0')
    expect(wrapper.text()).toContain('No team decks match.')

    await search.setValue('priya')
    expect(wrapper.get('#h-team').text()).toBe('Team decks · 4')
    expect(wrapper.text()).toContain('No decks match “priya”. Clear the search to see them all.')
  })

  it('shows a skeleton while loading, then a retry when loading fails', async () => {
    let fail = true
    const { wrapper } = await setup(() =>
      fail ? json(500, {}) : json(200, { decks: [deck('1')] }),
    )
    expect(wrapper.get('[role="alert"]').text()).toContain("Couldn't load your decks")
    expect(wrapper.find(`a[href="${TEAM_ROUTE}/decks?new=1"]`).exists()).toBe(false) // New deck only after a load

    fail = false
    const retry = wrapper.findAll('button').find((b) => b.text() === 'Try again')!
    await retry.trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.get('#h-own').text()).toBe('My decks · 1 active')
  })
})

describe('decks page: an unarchive whose answer was lost (#568)', () => {
  const archivedAt = '2026-12-01T00:00:00Z'
  async function lostUnarchive(saves: boolean, focusNext?: string) {
    let list = [deck('1'), deck('2', { archivedAt }), deck('3', { archivedAt })]
    const { wrapper } = await setup((init) => {
      if (init?.method !== 'PATCH') return json(200, { decks: list })
      if (saves) list = [deck('1'), deck('2'), deck('3', { archivedAt })]
      throw new TypeError('Failed to fetch')
    })
    await wrapper.get('button.mt-disclosure').trigger('click')
    const button = wrapper.get<HTMLButtonElement>('[aria-label="Unarchive Deck 2"]')
    button.element.focus()
    const click = button.trigger('click')
    button.element.blur() // as browsers do when the busy button is disabled
    if (focusNext) wrapper.get<HTMLElement>(focusNext).element.focus()
    await click
    await flushPromises()
    return wrapper
  }

  it('drops the failure and keeps focus once the list shows the deck as active', async () => {
    const wrapper = await lostUnarchive(true)
    expect(wrapper.find('[data-deck-id="2"]').exists()).toBe(true)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('button.mt-disclosure').element)
  })

  it('leaves focus on another control when the list shows the deck as active', async () => {
    const wrapper = await lostUnarchive(true, '[data-deck-id="1"]')
    expect(wrapper.find('[data-deck-id="2"]').exists()).toBe(true)
    expect(document.activeElement?.getAttribute('data-deck-id')).toBe('1')
  })

  it('keeps the failure while the deck is still archived', async () => {
    const wrapper = await lostUnarchive(false)
    expect(wrapper.get('[role="alert"]').text()).toContain(CONNECTION_TEXT)
  })
})

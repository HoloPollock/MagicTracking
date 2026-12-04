// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import App from '../../../src/App.vue'
import { createAppRouter } from '../../../src/router'
import { readySession } from './session-fixture'

const decisive = {
  wins: 6,
  losses: 3,
  draws: 1,
  total: 10,
  decisive: 9,
  winRate: 6 / 9,
  ciLower: 0.354,
  ciUpper: 0.879,
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

type Route = [prefix: string, answer: (url: string) => Response | Promise<Response>]

async function mountAt(
  path: string,
  summary: () => Response,
  attach = false,
  routes: Route[] = [],
) {
  await readySession()
  const fetch = vi.fn(async (url: string) => {
    if (url.startsWith('/api/v1/reports/summary')) return summary()
    const extra = routes.find(([prefix]) => url.startsWith(prefix))
    if (extra) return extra[1](url)
    if (url.startsWith('/api/v1/reports/matchups')) {
      return json(200, { groupBy: new URL(url, 'http://x').searchParams.get('groupBy'), rows: [] })
    }
    if (url.startsWith('/api/v1/reports/players')) return json(200, { rows: [] })
    if (url.startsWith('/api/v1/matches')) return json(200, { items: [], nextCursor: null })
    return json(200, { decks: [] })
  })
  vi.stubGlobal('fetch', fetch)
  const router = createAppRouter(createMemoryHistory())
  await router.push(path)
  await router.isReady()
  const wrapper = mount(App, {
    global: { plugins: [router] },
    ...(attach && { attachTo: document.body }),
  })
  await flushPromises()
  return Object.assign(wrapper, { router, fetch })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const match = (id: string, isOwn: boolean) => ({
  id,
  reporter: { membershipId: isOwn ? 'm1' : 'm2', displayName: isOwn ? 'Sam' : 'Alex Rivera' },
  deck: { id: 'd1', name: 'Rakdos Midrange' },
  format: 'pioneer',
  ownArchetype: { id: 'a1', displayName: 'Rakdos Midrange' },
  opponent: { kind: 'unknown' },
  mode: 'games',
  games: ['W', 'L', 'W'],
  outcome: 'W',
  note: null,
  loggedAt: '2026-12-02T20:10:00Z',
  updatedAt: '2026-12-02T20:10:00Z',
  version: 1,
  isOwn,
})

describe('results page', () => {
  it('shows a 6–3–1 record as 66.7%, 10 matches, and 9 decisive, with the interval', async () => {
    const w = await mountAt('/results', () => json(200, decisive))
    const text = w.get('.rs-stat').text()
    expect(w.get('.rs-stat__value').text()).toBe('66.7%')
    expect(text).toContain('35.4% – 87.9%')
    expect(text).toContain('6–3–1 W–L–D')
    expect(text).toContain('10 matches')
    expect(text).toContain('9 decisive')
    expect(text).toContain('My win rate · all formats')
  })

  it('shows no percentage or interval without decisive matches, never 0%', async () => {
    const w = await mountAt('/results', () =>
      json(200, {
        wins: 0,
        losses: 0,
        draws: 2,
        total: 2,
        decisive: 0,
        winRate: null,
        ciLower: null,
        ciUpper: null,
      }),
    )
    const text = w.get('.rs-stat').text()
    expect(text).toContain('No win % yet')
    expect(text).not.toContain('0%')
    expect(w.find('.rs-stat__ci').exists()).toBe(false)
    expect(w.find('.rs-ci-bar').exists()).toBe(false)
    expect(text).toContain('0–0–2 W–L–D')
    expect(text).toContain('0 decisive')
  })

  it('counts reports and explains mirrored entries in the team view', async () => {
    const w = await mountAt('/results?view=team', () => json(200, decisive))
    const text = w.get('.rs-stat').text()
    expect(text).toContain('Team win rate')
    expect(text).toContain('10 reports')
    expect(text).toContain('Counts player reports, not unique matches.')
  })

  it('drops an invalid filter from the URL with a notice and sends only valid ones', async () => {
    const w = await mountAt('/results?format=vintage&player=m-sam', () => json(200, decisive))
    expect(w.router.currentRoute.value.query).toEqual({})
    expect(w.text()).toContain('Some filters were removed')
    const urls = w.fetch.mock.calls.map(([url]) => url)
    expect(urls.filter((u) => u.startsWith('/api/v1/reports/summary')).at(-1)).toBe(
      '/api/v1/reports/summary?',
    )
  })

  it('switches view through the URL and drops the player filter for My results', async () => {
    const w = await mountAt('/results?view=team&player=m-sam&format=modern', () =>
      json(200, decisive),
    )
    expect(w.text()).toContain('Showing One player · Modern')
    await w.get('[data-value="my"]').trigger('click')
    await flushPromises()
    expect(w.router.currentRoute.value.query).toEqual({ format: 'modern' })
    expect(w.get('[data-value="my"]').attributes('aria-checked')).toBe('true')
    await w.get('.mt-segmented').trigger('keydown', { key: 'ArrowRight' })
    await flushPromises()
    expect(w.router.currentRoute.value.query).toEqual({ view: 'team', format: 'modern' })
  })

  it('shows the empty states and clears filters', async () => {
    const none = { ...decisive, wins: 0, losses: 0, draws: 0, total: 0, decisive: 0 }
    const empty = { ...none, winRate: null, ciLower: null, ciUpper: null }
    const w = await mountAt('/results?format=modern', () => json(200, empty), true)
    expect(w.text()).toContain('No matches for these filters')
    await w.get('.rs-empty button').trigger('click')
    await flushPromises()
    expect(w.router.currentRoute.value.query).toEqual({})
    // The clicked button is gone; focus lands on the selected view, not the page body.
    expect(document.activeElement?.getAttribute('data-value')).toBe('my')
    w.unmount()
    expect(w.text()).toContain('No matches yet')
  })

  it('shows an error with Try again', async () => {
    let fail = true
    const w = await mountAt('/results', () =>
      fail
        ? json(500, { error: { code: 'internal', message: 'x', requestId: 'r' } })
        : json(200, decisive),
    )
    expect(w.get('[role="alert"]').text()).toContain("Couldn't load results")
    fail = false
    await w.get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(w.get('.rs-stat__value').text()).toBe('66.7%')
  })

  it('expands the help text from the disclosure', async () => {
    const w = await mountAt('/results', () => json(200, decisive))
    const button = w.get('.rs-disclosure')
    const help = w.get(`#${button.attributes('aria-controls')}`)
    expect(help.attributes('hidden')).toBeDefined()
    await button.trigger('click')
    expect(button.attributes('aria-expanded')).toBe('true')
    expect(help.attributes('hidden')).toBeUndefined()
    expect(help.text()).toContain('Wilson interval')
  })

  it('shows grouped tables with the Unknown row and no percentage without decisive matches', async () => {
    const row = (group: object, wins: number, losses: number, draws: number) => ({
      group,
      wins,
      losses,
      draws,
      total: wins + losses + draws,
      decisive: wins + losses,
      winRate: wins + losses ? wins / (wins + losses) : null,
    })
    const w = await mountAt('/results', () => json(200, decisive), false, [
      [
        '/api/v1/reports/matchups?groupBy=opponentArchetype',
        () =>
          json(200, {
            groupBy: 'opponentArchetype',
            rows: [
              row(
                { kind: 'archetype', id: 'a2', displayName: 'Izzet Phoenix', format: 'pioneer' },
                4,
                2,
                1,
              ),
              row({ kind: 'unknown' }, 0, 0, 1),
            ],
          }),
      ],
    ])
    const table = w.get('[aria-label="By opposing archetype (my)"]')
    const rows = table.findAll('tbody tr').map((r) => r.text())
    expect(rows[0]).toContain('Izzet Phoenix')
    expect(rows[0]).toContain('66.7%')
    expect(rows[1]).toContain('Unknown archetype')
    expect(rows[1]).toContain('No decisive matches')
    expect(rows[1]).not.toContain('0.0%')
    // Deck and matchup rows never carry an interval.
    expect(table.text()).not.toContain('CI')
    expect(w.find('[aria-label="By saved deck (my)"]').exists()).toBe(true)
  })

  it('sorts most decisive first by default, with Win % and Decisive sort buttons', async () => {
    const row = (id: string, name: string, wins: number, losses: number) => ({
      group: { kind: 'archetype', id, displayName: name, format: 'pioneer' },
      wins,
      losses,
      draws: 0,
      total: wins + losses,
      decisive: wins + losses,
      winRate: wins + losses ? wins / (wins + losses) : null,
    })
    const w = await mountAt('/results', () => json(200, decisive), false, [
      [
        '/api/v1/reports/matchups?groupBy=opponentArchetype',
        () =>
          json(200, {
            groupBy: 'opponentArchetype',
            rows: [row('a', 'Alpha', 3, 2), row('n', 'None', 0, 0), row('b', 'Beta', 10, 10)],
          }),
      ],
    ])
    const table = () => w.get('[aria-label="By opposing archetype (my)"]')
    const order = () =>
      table()
        .findAll('tbody th')
        .map((th) => th.text())
    const sortOf = (label: string) =>
      table()
        .findAll('thead th')
        .find((th) => th.text().startsWith(label))!
        .attributes('aria-sort')
    expect(order()).toEqual(['Beta', 'Alpha', 'None'])
    expect(sortOf('Decisive')).toBe('descending')
    expect(sortOf('Win %')).toBeUndefined()

    const winButton = table()
      .findAll('thead button')
      .find((b) => b.text() === 'Win %')!
    await winButton.trigger('click')
    expect(order()).toEqual(['Alpha', 'Beta', 'None'])
    expect(sortOf('Win %')).toBe('descending')
    expect(sortOf('Decisive')).toBeUndefined()
    await winButton.trigger('click')
    // Rows without decisive matches stay last in either direction.
    expect(order()).toEqual(['Beta', 'Alpha', 'None'])
    expect(sortOf('Win %')).toBe('ascending')

    await table()
      .findAll('thead button')
      .find((b) => b.text() === 'Decisive')!
      .trigger('click')
    expect(order()).toEqual(['Beta', 'Alpha', 'None'])
    expect(sortOf('Decisive')).toBe('descending')
    await table()
      .findAll('thead button')
      .find((b) => b.text() === 'Decisive')!
      .trigger('click')
    // Decisive is a count, so zero-decisive rows sort first when ascending.
    expect(order()).toEqual(['None', 'Alpha', 'Beta'])
    expect(sortOf('Decisive')).toBe('ascending')
  })

  it('compares players in the team view, with intervals and former members marked', async () => {
    const w = await mountAt('/results?view=team', () => json(200, decisive), false, [
      [
        '/api/v1/reports/players',
        () =>
          json(200, {
            rows: [
              {
                player: { membershipId: 'm2', displayName: 'Jordan Lee', formerMember: true },
                summary: decisive,
              },
            ],
          }),
      ],
    ])
    const players = w.get('[aria-label="Players (team)"]')
    expect(players.text()).toContain('Jordan Lee')
    expect(players.text()).toContain('Former member')
    expect(players.text()).toContain('35.4–87.9%')
    expect(w.find('[aria-label="By saved deck (my)"]').exists()).toBe(false)
  })

  it('links recent matches, offers Edit only on own entries, and loads more', async () => {
    const w = await mountAt('/results?view=team', () => json(200, decisive), true, [
      [
        '/api/v1/matches',
        (url) =>
          url.includes('cursor=c1')
            ? json(200, { items: [match('x3', true)], nextCursor: null })
            : json(200, { items: [match('x1', true), match('x2', false)], nextCursor: 'c1' }),
      ],
    ])
    const recent = () => w.get('[aria-label="Recent matches (team)"]')
    const rows = recent().findAll('tbody tr')
    expect(rows[0]!.text()).toContain('W · Win 2–1')
    expect(rows[0]!.find('a[href="/matches/x1"]').exists()).toBe(true)
    expect(rows[0]!.text()).toContain('Edit')
    expect(rows[1]!.find('a[href="/matches/x2"]').exists()).toBe(true)
    expect(rows[1]!.text()).not.toContain('Edit')
    expect(rows[1]!.text()).toContain('Alex')

    await recent().get('.rs-more button').trigger('click')
    await flushPromises()
    expect(recent().findAll('tbody tr')).toHaveLength(3)
    expect(recent().find('.rs-more').exists()).toBe(false)
    // The button is gone after the last page: focus stays in the table, and the rows are announced.
    expect(document.activeElement).toBe(recent().element)
    expect(recent().get('[aria-live="polite"]').text()).toBe('1 more match loaded.')
    w.unmount()
  })

  it('announces a second Load more page even when it has the same number of rows', async () => {
    let release: () => void = () => {}
    const w = await mountAt('/results', () => json(200, decisive), false, [
      [
        '/api/v1/matches',
        async (url) => {
          if (url.includes('cursor=c2')) {
            await new Promise<void>((resolve) => (release = resolve))
            return json(200, { items: [match('x3', true)], nextCursor: null })
          }
          if (url.includes('cursor=c1'))
            return json(200, { items: [match('x2', true)], nextCursor: 'c2' })
          return json(200, { items: [match('x1', true)], nextCursor: 'c1' })
        },
      ],
    ])
    const recent = () => w.get('[aria-label="Recent matches (my)"]')
    const live = () => recent().get('[aria-live="polite"]').text()
    await recent().get('.rs-more button').trigger('click')
    await flushPromises()
    expect(live()).toBe('1 more match loaded.')

    await recent().get('.rs-more button').trigger('click')
    await flushPromises()
    // Cleared while the page loads, so the same text is a change the screen reader announces.
    expect(live()).toBe('')
    release()
    await flushPromises()
    expect(recent().findAll('tbody tr')).toHaveLength(3)
    expect(live()).toBe('1 more match loaded.')
  })

  it('keeps the loaded rows and offers Try again when Load more fails', async () => {
    let failNext = true
    const w = await mountAt('/results', () => json(200, decisive), false, [
      [
        '/api/v1/matches',
        (url) => {
          if (!url.includes('cursor=c1')) {
            return json(200, { items: [match('x1', true)], nextCursor: 'c1' })
          }
          if (failNext) {
            failNext = false
            return json(500, { error: { code: 'internal', message: 'boom' } })
          }
          return json(200, { items: [match('x2', true)], nextCursor: null })
        },
      ],
    ])
    const recent = () => w.get('[aria-label="Recent matches (my)"]')
    await recent().get('.rs-more button').trigger('click')
    await flushPromises()
    expect(recent().findAll('tbody tr')).toHaveLength(1)
    expect(recent().get('[role="alert"]').text()).toBe("Couldn't load more matches.")
    expect(recent().get('.rs-more button').text()).toBe('Try again')

    await recent().get('.rs-more button').trigger('click')
    await flushPromises()
    expect(recent().findAll('tbody tr')).toHaveLength(2)
    expect(recent().find('.rs-more').exists()).toBe(false)
  })
})

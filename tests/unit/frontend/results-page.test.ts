// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import type { ListedMatch } from '../../../shared/contracts/matches'
import type { MatchupGroup, MatchupRow } from '../../../shared/contracts/reports'
import App from '../../../src/App.vue'
import { createAppRouter } from '../../../src/router'
import { loadSession, refreshSession } from '../../../src/composables/useSession'
import { bootstrapFixture, readySession, TEAM_API, teamRoute, TEAM_ROUTE } from './session-fixture'
import { buildBootstrap, type FlagOverrides } from '../../builders/bootstrap'
import { buildListedMatch, buildMatchList } from '../../builders/matches'
import {
  buildMatchupRow,
  buildMatchups,
  buildPlayerRow,
  buildPlayers,
  buildSummary,
} from '../../builders/reports'

const decisive = { wins: 6, losses: 3, draws: 1 }
const decisiveSummary = buildSummary(decisive)
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

type Route = [prefix: string, answer: (url: string) => Response | Promise<Response>]

async function mountAt(
  path: string,
  summary: (url: string) => Response | Promise<Response>,
  attach = false,
  routes: Route[] = [],
  flags: FlagOverrides = {},
) {
  await readySession({ flags })
  const fetch = vi.fn(async (url: string) => {
    if (url.startsWith(`${TEAM_API}/reports/summary`)) return summary(url)
    const extra = routes.find(([prefix]) => url.startsWith(prefix))
    if (extra) return extra[1](url)
    if (url.startsWith(`${TEAM_API}/reports/matchups`)) {
      return json(
        200,
        buildMatchups({
          groupBy: new URL(url, 'http://x').searchParams.get('groupBy') as MatchupGroup,
        }),
      )
    }
    if (url.startsWith(`${TEAM_API}/reports/players`)) {
      return json(200, buildPlayers())
    }
    if (url.startsWith(`${TEAM_API}/matches`)) return json(200, buildMatchList())
    return json(200, { decks: [] })
  })
  vi.stubGlobal('fetch', fetch)
  const router = createAppRouter(createMemoryHistory())
  await router.push(teamRoute(path))
  await router.isReady()
  const wrapper = mount(App, {
    global: { plugins: [router] },
    ...(attach && { attachTo: document.body }),
  })
  await flushPromises()
  return Object.assign(wrapper, { router, fetch })
}

beforeAll(() => {
  // happy-dom lacks the modal dialog methods; the browser provides them.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const match = (id: string, isOwn: boolean, over: Partial<ListedMatch> = {}) =>
  buildListedMatch({
    id,
    reporter: { membershipId: isOwn ? 'm1' : 'm2', displayName: isOwn ? 'Sam' : 'Alex Rivera' },
    isOwn,
    ...over,
  })

describe('results page', () => {
  it('shows a 6–3–1 record as 66.7%, 10 matches, and 9 decisive, with the interval', async () => {
    const w = await mountAt('/results', () => json(200, decisiveSummary))
    const text = w.get('.rs-stat').text()
    expect(w.get('.rs-stat__value').text()).toBe('66.7%')
    expect(text).toContain('35.4% – 87.9%')
    expect(text).toContain('6–3–1 W–L–D')
    expect(text).toContain('10 matches')
    expect(text).toContain('9 decisive')
    expect(text).toContain('My win rate · all formats')
  })

  it('shows no percentage or interval without decisive matches, never 0%', async () => {
    const w = await mountAt('/results', () => json(200, buildSummary({ draws: 2 })))
    const text = w.get('.rs-stat').text()
    expect(text).toContain('No win % yet')
    expect(text).not.toContain('0%')
    expect(w.find('.rs-stat__ci').exists()).toBe(false)
    expect(w.find('.rs-ci-bar').exists()).toBe(false)
    expect(text).toContain('0–0–2 W–L–D')
    expect(text).toContain('0 decisive')
  })

  it('counts reports and explains mirrored entries in the team view', async () => {
    const w = await mountAt('/results?view=team', () => json(200, decisiveSummary))
    const text = w.get('.rs-stat').text()
    expect(text).toContain('Team win rate')
    expect(text).toContain('10 reports')
    expect(text).toContain('Counts player reports, not unique matches.')
  })

  it('drops an invalid filter from the URL with a notice and sends only valid ones', async () => {
    const w = await mountAt('/results?format=vintage&player=m-sam', () =>
      json(200, decisiveSummary),
    )
    expect(w.router.currentRoute.value.query).toEqual({})
    expect(w.get('.mt-alert--info .mt-alert__title').text()).toBe('Some filters were removed')
    const urls = w.fetch.mock.calls.map(([url]) => url)
    expect(urls.filter((u) => u.startsWith(`${TEAM_API}/reports/summary`)).at(-1)).toBe(
      `${TEAM_API}/reports/summary?`,
    )
  })

  it('switches view through the URL and drops the player filter for My results', async () => {
    const sam = { membershipId: 'm-sam', displayName: 'Sam Okafor', formerMember: false }
    const w = await mountAt(
      '/results?view=team&player=m-sam&format=modern',
      () => json(200, decisiveSummary),
      false,
      [
        [
          `${TEAM_API}/reports/players`,
          () => json(200, buildPlayers({ rows: [buildPlayerRow({ player: sam, ...decisive })] })),
        ],
      ],
    )
    expect(w.text()).toContain('Showing Sam Okafor · Modern')
    await w.get('[data-value="my"]').trigger('click')
    await flushPromises()
    expect(w.router.currentRoute.value.query).toEqual({ format: 'modern' })
    expect(w.get('[data-value="my"]').attributes('aria-checked')).toBe('true')
    await w.get('.mt-segmented').trigger('keydown', { key: 'ArrowRight' })
    await flushPromises()
    expect(w.router.currentRoute.value.query).toEqual({ view: 'team', format: 'modern' })
  })

  it('shows the empty states and clears filters', async () => {
    const w = await mountAt('/results?format=modern', () => json(200, buildSummary()), true)
    expect(w.get('.rs-empty').text()).toContain('No matches for these filters')
    expect(w.get('.rs-empty .mt-help').text()).toBe('Try other filters.')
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
        : json(200, decisiveSummary),
    )
    expect(w.get('[role="alert"]').text()).toContain("Couldn't load results")
    fail = false
    await w.get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(w.get('.rs-stat__value').text()).toBe('66.7%')
  })

  it('shows the summary and three table skeletons while loading', async () => {
    let release: () => void = () => {}
    const w = await mountAt('/results', async () => {
      await new Promise<void>((resolve) => (release = resolve))
      return json(200, decisiveSummary)
    })
    const loading = w.get('[role="status"][aria-busy="true"]')
    expect(loading.attributes('aria-label')).toBe('Loading results')
    expect(loading.findAll('.mt-skeleton')).toHaveLength(3)
    release()
    await flushPromises()
    expect(w.get('.rs-stat__value').text()).toBe('66.7%')
  })

  it('expands the help text from the disclosure', async () => {
    const w = await mountAt('/results', () => json(200, decisiveSummary))
    const button = w.get('.rs-disclosure')
    const help = w.get(`#${button.attributes('aria-controls')}`)
    expect(help.attributes('hidden')).toBeDefined()
    await button.trigger('click')
    expect(button.attributes('aria-expanded')).toBe('true')
    expect(help.attributes('hidden')).toBeUndefined()
    expect(help.text()).toContain('Wilson interval')
  })

  it('shows grouped tables with the Unknown row and no percentage without decisive matches', async () => {
    const row = (group: MatchupRow['group'], wins: number, losses: number, draws: number) =>
      buildMatchupRow({ group, wins, losses, draws })
    const w = await mountAt('/results', () => json(200, decisiveSummary), false, [
      [
        `${TEAM_API}/reports/matchups?groupBy=opponentArchetype`,
        () =>
          json(
            200,
            buildMatchups({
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
          ),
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
    const row = (id: string, name: string, wins: number, losses: number) =>
      buildMatchupRow({
        group: { kind: 'archetype', id, displayName: name, format: 'pioneer' },
        wins,
        losses,
      })
    const w = await mountAt('/results', () => json(200, decisiveSummary), false, [
      [
        `${TEAM_API}/reports/matchups?groupBy=opponentArchetype`,
        () =>
          json(
            200,
            buildMatchups({
              groupBy: 'opponentArchetype',
              rows: [row('a', 'Alpha', 3, 2), row('n', 'None', 0, 0), row('b', 'Beta', 10, 10)],
            }),
          ),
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
    const w = await mountAt('/results?view=team', () => json(200, decisiveSummary), false, [
      [
        `${TEAM_API}/reports/players`,
        () =>
          json(
            200,
            buildPlayers({
              rows: [
                buildPlayerRow({
                  player: { membershipId: 'm2', displayName: 'Jordan Lee', formerMember: true },
                  ...decisive,
                }),
              ],
            }),
          ),
      ],
    ])
    const players = w.get('[aria-label="Players (team)"]')
    expect(players.text()).toContain('Jordan Lee')
    expect(players.text()).toContain('Former member')
    expect(players.text()).toContain('35.4–87.9%')
    expect(w.find('[aria-label="By saved deck (my)"]').exists()).toBe(false)
  })

  it('links recent matches, offers Edit only on own entries, and loads more', async () => {
    const w = await mountAt('/results?view=team', () => json(200, decisiveSummary), true, [
      [
        `${TEAM_API}/matches`,
        (url) =>
          url.includes('cursor=c1')
            ? json(200, buildMatchList({ items: [match('x3', true)] }))
            : json(
                200,
                buildMatchList({
                  items: [match('x1', true), match('x2', false)],
                  nextCursor: 'c1',
                }),
              ),
      ],
    ])
    const recent = () => w.get('[aria-label="Recent matches (team)"]')
    const rows = recent().findAll('tbody tr')
    expect(rows[0]!.text()).toContain('W · Win 2–1')
    expect(rows[0]!.find(`a[href="${TEAM_ROUTE}/matches/x1"]`).exists()).toBe(true)
    expect(rows[0]!.text()).toContain('Edit')
    expect(rows[1]!.find(`a[href="${TEAM_ROUTE}/matches/x2"]`).exists()).toBe(true)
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
    const w = await mountAt('/results', () => json(200, decisiveSummary), false, [
      [
        `${TEAM_API}/matches`,
        async (url) => {
          if (url.includes('cursor=c2')) {
            await new Promise<void>((resolve) => (release = resolve))
            return json(200, buildMatchList({ items: [match('x3', true)] }))
          }
          if (url.includes('cursor=c1'))
            return json(200, buildMatchList({ items: [match('x2', true)], nextCursor: 'c2' }))
          return json(200, buildMatchList({ items: [match('x1', true)], nextCursor: 'c1' }))
        },
      ],
    ])
    const recent = () => w.get('[aria-label="Recent matches (my)"]')
    const live = () => recent().get('[aria-live="polite"]').text()
    expect(recent().get('caption span:last-child').text()).toBe('Newest first.')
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
    const w = await mountAt('/results', () => json(200, decisiveSummary), false, [
      [
        `${TEAM_API}/matches`,
        (url) => {
          if (!url.includes('cursor=c1')) {
            return json(200, buildMatchList({ items: [match('x1', true)], nextCursor: 'c1' }))
          }
          if (failNext) {
            failNext = false
            return json(500, { error: { code: 'internal', message: 'boom' } })
          }
          return json(200, buildMatchList({ items: [match('x2', true)] }))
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

describe('results: include games between teammates (#422)', () => {
  const urls = (w: { fetch: { mock: { calls: [string][] } } }, prefix: string) =>
    w.fetch.mock.calls.map(([u]) => u).filter((u) => u.startsWith(prefix))
  const toggle = (w: { find: (s: string) => { exists: () => boolean } }) =>
    w.find('input[role="switch"]')
  const line = () => document.getElementById('rs-teammate-count')!.textContent!.trim()
  const note = () =>
    [...document.querySelectorAll('.rs-stat p.mt-help')]
      .map((p) => p.textContent!.trim())
      .find((t) => t.startsWith('Counts player reports'))

  it('is off by default in the team view, says how many were left out, and sends nothing', async () => {
    const w = await mountAt(
      '/results?view=team',
      () => json(200, buildSummary({ ...decisive, excludedTeammateGames: 12 })),
      true,
    )
    const input = w.get<HTMLInputElement>('input[role="switch"]')
    expect(input.element.checked).toBe(false)
    expect(input.element.closest('label')!.textContent!.trim()).toBe(
      'Include games between teammates',
    )
    expect(input.attributes('aria-describedby')).toBe('rs-teammate-count')
    expect(line()).toBe('Leaving out 12 reports of games between teammates.')
    expect(note()).toBe(
      'Counts player reports, not unique matches. Matches marked as against a teammate are left out; a match only one side marked still counts once.',
    )
    for (const u of w.fetch.mock.calls.map(([u]) => u)) {
      expect(u).not.toContain('includeTeammateGames')
    }
    w.unmount()
  })

  it.each([
    [0, 'No games between teammates to leave out.'],
    [1, 'Leaving out 1 report of a game between teammates.'],
  ])('says so for %i left out', async (n, text) => {
    const w = await mountAt(
      '/results?view=team',
      () => json(200, buildSummary({ ...decisive, excludedTeammateGames: n })),
      true,
    )
    expect(line()).toBe(text)
    w.unmount()
  })

  it('turning it on puts it in the URL and sends it to summary, matchups and players only', async () => {
    const w = await mountAt(
      '/results?view=team&format=modern',
      () => json(200, decisiveSummary),
      true,
    )
    const matchCalls = urls(w, `${TEAM_API}/matches`).length
    await w.get('input[role="switch"]').setValue(true)
    await flushPromises()
    expect(w.router.currentRoute.value.query).toEqual({
      view: 'team',
      format: 'modern',
      includeTeammateGames: 'true',
    })
    for (const prefix of ['/reports/summary', '/reports/matchups', '/reports/players']) {
      expect(urls(w, `${TEAM_API}${prefix}`).at(-1)).toContain('includeTeammateGames=true')
    }
    // The match list is never filtered by the switch, so it isn't even reloaded.
    expect(urls(w, `${TEAM_API}/matches`)).toHaveLength(matchCalls)
    expect(w.get<HTMLInputElement>('input[role="switch"]').element.checked).toBe(true)
    expect(line()).toBe(
      'Including games between teammates. Each one can count twice, once from each side.',
    )
    expect(note()).toContain('can appear twice, once from each side.')
    // Back turns it off again.
    w.router.back()
    await flushPromises()
    expect(w.get<HTMLInputElement>('input[role="switch"]').element.checked).toBe(false)
    expect(urls(w, `${TEAM_API}/reports/summary`).at(-1)).not.toContain('includeTeammateGames')
    w.unmount()
  })

  it('reads it from the URL on load, and Clear filters turns it off', async () => {
    const w = await mountAt(
      '/results?view=team&format=modern&includeTeammateGames=true',
      () => json(200, decisiveSummary),
      true,
    )
    expect(w.get<HTMLInputElement>('input[role="switch"]').element.checked).toBe(true)
    expect(urls(w, `${TEAM_API}/reports/summary`)[0]).toContain('includeTeammateGames=true')
    expect(w.text()).toContain('Showing Modern')
    const clear = w.findAll('button').find((b) => b.text() === 'Clear filters')!
    await clear.trigger('click')
    await flushPromises()
    expect(w.router.currentRoute.value.query).toEqual({ view: 'team' })
    expect(w.get<HTMLInputElement>('input[role="switch"]').element.checked).toBe(false)
    w.unmount()
  })

  it('turns off with "Clear all filters" in the Filters sheet too', async () => {
    const w = await mountAt(
      '/results?view=team&format=modern&includeTeammateGames=true',
      () => json(200, decisiveSummary),
      true,
    )
    const press = async (name: string) => {
      w.findAll('button')
        .find((b) => b.text() === name)!
        .element.click()
      await flushPromises()
    }
    await press('Filters')
    await press('Clear all filters')
    expect(w.router.currentRoute.value.query).toEqual({ view: 'team' })
    expect(w.get<HTMLInputElement>('input[role="switch"]').element.checked).toBe(false)
    expect(w.find('dialog').exists()).toBe(false)
    expect(document.activeElement?.textContent?.trim()).toBe('Filters')
    w.unmount()
  })

  it('names the two archetype lists in the Filters sheet apart', async () => {
    const w = await mountAt('/results?format=modern', () => json(200, decisiveSummary), true)
    await w.get('.rs-filterbar button').trigger('click')
    await flushPromises()
    expect(w.findAll('dialog [role="listbox"]').map((l) => l.attributes('aria-label'))).toEqual([
      'Own archetypes',
      'Opposing archetypes',
    ])
    w.unmount()
  })

  it('hides the count line while results load', async () => {
    const w = await mountAt('/results?view=team', () => new Promise<Response>(() => {}), true)
    expect(toggle(w).exists()).toBe(true)
    expect(line()).toBe('')
    w.unmount()
  })

  it('hides the "on" line while results load and after the summary fails', async () => {
    const pending = await mountAt(
      '/results?view=team&includeTeammateGames=true',
      () => new Promise<Response>(() => {}),
      true,
    )
    expect(pending.get<HTMLInputElement>('input[role="switch"]').element.checked).toBe(true)
    expect(line()).toBe('')
    pending.unmount()
    const failed = await mountAt(
      '/results?view=team&includeTeammateGames=true',
      () => json(500, { error: { code: 'internal' } }),
      true,
    )
    expect(failed.text()).toContain('Try again')
    expect(line()).toBe('')
    failed.unmount()
  })

  it('explains Team totals in the help for each switch state', async () => {
    const bullet = (w: {
      get: (s: string) => { findAll: (s: string) => { text: () => string }[] }
    }) =>
      w
        .get('.rs-help')
        .findAll('li')
        .map((li) => li.text())
        .find((t) => t.startsWith('Team totals'))
    const off = await mountAt('/results?view=team', () => json(200, decisiveSummary))
    expect(bullet(off)).toBe(
      'Team totals are player reports. Matches marked as against a teammate are left out unless you include them; a match only one side marked still counts once.',
    )
    off.unmount()
    const on = await mountAt('/results?view=team&includeTeammateGames=true', () =>
      json(200, decisiveSummary),
    )
    expect(bullet(on)).toBe(
      'Team totals are player reports. A match between two teammates is logged by each of them, so it can count twice.',
    )
    on.unmount()
  })

  it('leaves the switch out of the My results URL, so Team starts off again', async () => {
    const w = await mountAt(
      '/results?view=team&format=modern&includeTeammateGames=true',
      () => json(200, decisiveSummary),
      true,
    )
    await w.get('[data-value="my"]').trigger('click')
    await flushPromises()
    expect(w.router.currentRoute.value.query).toEqual({ format: 'modern' })
    await w.get('[data-value="team"]').trigger('click')
    await flushPromises()
    expect(w.router.currentRoute.value.query).toEqual({ view: 'team', format: 'modern' })
    expect(w.get<HTMLInputElement>('input[role="switch"]').element.checked).toBe(false)
    w.unmount()
  })

  it("forgets the previous viewer's player names when the account changes", async () => {
    const sam = { membershipId: 'm-sam', displayName: 'Sam Okafor', formerMember: false }
    let hold = false
    const other = buildBootstrap({
      viewer: { membershipId: '22222222-2222-4222-8222-222222222222' },
    })
    const w = await mountAt(
      '/results?view=team&player=m-sam',
      () => json(200, decisiveSummary),
      true,
      [
        [`${TEAM_API}/bootstrap`, () => json(200, other)],
        [
          `${TEAM_API}/reports/players`,
          () =>
            hold
              ? new Promise<Response>(() => {})
              : json(200, buildPlayers({ rows: [buildPlayerRow({ player: sam, ...decisive })] })),
        ],
      ],
    )
    expect(w.text()).toContain('Showing Sam Okafor')
    hold = true
    await refreshSession()
    await flushPromises()
    expect(w.text()).not.toContain('Sam Okafor')
    expect(w.text()).toContain('Showing Selected player')
    w.unmount()
  })

  it.each([
    [
      'Players (team)',
      '/reports/players',
      () => buildPlayers({ rows: [buildPlayerRow(decisive)] }),
    ],
    [
      'By opposing archetype (team)',
      '/reports/matchups',
      () => buildMatchups({ groupBy: 'opponentArchetype', rows: [buildMatchupRow(decisive)] }),
    ],
  ])('offers Try again when the %s table fails, and brings it back', async (label, path, body) => {
    let down = true
    const w = await mountAt('/results?view=team', () => json(200, decisiveSummary), true, [
      [`${TEAM_API}${path}`, () => (down ? json(500, {}) : json(200, body()))],
    ])
    expect(w.get('.rs-grid [role="alert"]').text()).toContain("Some tables couldn't load.")
    expect(w.find(`[aria-label="${label}"]`).exists()).toBe(false)
    down = false
    await w.get('.rs-grid [role="alert"] button').trigger('click')
    await flushPromises()
    expect(w.find('.rs-grid [role="alert"]').exists()).toBe(false)
    expect(w.find(`[aria-label="${label}"]`).exists()).toBe(true)
    w.unmount()
  })

  it('has no switch in My results and never sends it there', async () => {
    const w = await mountAt('/results?includeTeammateGames=true', () => json(200, decisiveSummary))
    expect(toggle(w).exists()).toBe(false)
    expect(w.find('#rs-teammate-count').exists()).toBe(false)
    expect(w.get('.rs-help').text()).not.toContain('left out unless you include them')
    for (const u of w.fetch.mock.calls.map(([u]) => u)) {
      expect(u).not.toContain('includeTeammateGames')
    }
  })
})

describe('results: teammate line in Recent matches (#432)', () => {
  const vsTeammate = (id: string, isOwn: boolean, membershipId: string, displayName: string) =>
    match(id, isOwn, {
      opponent: { kind: 'known', archetype: { id: 'a2', displayName: 'Izzet Phoenix' } },
      opponentMember: { membershipId, displayName },
    })
  const items = [
    vsTeammate('t1', true, 'm2', 'Alex Rivera'),
    match('t2', false),
    match('t3', true),
    // m9 is a former member: shown by stored name, like a former reporter in the Player column.
    vsTeammate('t4', false, 'm9', 'Jordan Former'),
  ]
  const mountList = (path: string) =>
    mountAt(path, () => json(200, decisiveSummary), true, [
      [`${TEAM_API}/matches`, () => json(200, buildMatchList({ items }))],
    ])
  const opponentCells = (w: Awaited<ReturnType<typeof mountList>>, view: string) => {
    const table = w.get(`[aria-label="Recent matches (${view})"]`)
    const col = table.findAll('thead th').findIndex((th) => th.text() === 'Opponent')
    // The row header (Logged) is a th, so the Opponent column is td number col - 1.
    return table.findAll('tbody tr').map((r) => r.findAll('td')[col - 1]!)
  }

  it.each(['my', 'team'])(
    'shows "Teammate: {name}" only when set, in the %s view',
    async (view) => {
      const w = await mountList(`/results?view=${view}`)
      const cells = opponentCells(w, view)
      expect(cells.map((c) => c.text().replace(/\s+/g, ' '))).toEqual([
        'Izzet Phoenix Teammate: Alex Rivera',
        'Unknown archetype',
        'Unknown archetype',
        'Izzet Phoenix Teammate: Jordan Former',
      ])
      const sub = cells[0]!.get('.rs-sub')
      expect(sub.text()).toBe('Teammate: Alex Rivera')
      // Part of the cell's text for screen readers.
      expect(sub.attributes('aria-hidden')).toBeUndefined()
      expect(cells[1]!.find('.rs-sub').exists()).toBe(false)
      expect(cells[2]!.find('.rs-sub').exists()).toBe(false)
      w.unmount()
    },
  )

  it.each([
    ['off', '/results?view=team'],
    ['on', '/results?view=team&includeTeammateGames=true'],
  ])('keeps teammate matches listed with the switch %s', async (_state, path) => {
    const w = await mountList(path)
    expect(opponentCells(w, 'team')).toHaveLength(4)
    expect(w.findAll('.rs-sub').map((s) => s.text())).toEqual([
      'Teammate: Alex Rivera',
      'Teammate: Jordan Former',
    ])
    for (const [u] of w.fetch.mock.calls as [string][]) {
      if (u.startsWith(`${TEAM_API}/matches`)) expect(u).not.toContain('includeTeammateGames')
    }
    w.unmount()
  })
})

describe('results filters sheet', () => {
  const me = bootstrapFixture.viewer.membershipId
  const ids = {
    pioDeck: '20000000-0000-4000-8000-000000000001',
    modDeck: '20000000-0000-4000-8000-000000000002',
    theirDeck: '20000000-0000-4000-8000-000000000003',
    rakdos: '30000000-0000-4000-8000-000000000001',
    phoenix: '30000000-0000-4000-8000-000000000002',
    murktide: '30000000-0000-4000-8000-000000000003',
    alex: '40000000-0000-4000-8000-000000000001',
  }
  const teamDeck = (id: string, name: string, format: string, owner = me) => ({
    id,
    name,
    format,
    archetype: { id: ids.rakdos, displayName: 'Rakdos Midrange' },
    owner: { membershipId: owner, displayName: owner === me ? 'Sam' : 'Alex', formerMember: false },
    archivedAt: null,
    hasMatches: true,
    matchCount: 1,
    version: 1,
  })
  const archetype = (id: string, displayName: string, format: string) => ({
    id,
    format,
    displayName,
    canonicalId: id,
  })
  const catalogs: Record<string, unknown[]> = {
    pioneer: [
      archetype(ids.rakdos, 'Rakdos Midrange', 'pioneer'),
      archetype(ids.phoenix, 'Izzet Phoenix', 'pioneer'),
    ],
    modern: [archetype(ids.murktide, 'Murktide', 'modern')],
    standard: [],
  }
  const routes: Route[] = [
    [
      `${TEAM_API}/decks`,
      () =>
        json(200, {
          decks: [
            teamDeck(ids.pioDeck, 'Rakdos Midrange', 'pioneer'),
            teamDeck(ids.modDeck, 'Murktide', 'modern'),
            teamDeck(ids.theirDeck, 'Alex Phoenix', 'pioneer', ids.alex),
          ],
        }),
    ],
    [
      `${TEAM_API}/archetypes`,
      (url) =>
        json(200, { archetypes: catalogs[new URL(url, 'http://x').searchParams.get('format')!] }),
    ],
    [
      `${TEAM_API}/reports/players`,
      () =>
        json(
          200,
          buildPlayers({
            rows: [
              buildPlayerRow({
                player: { membershipId: ids.alex, displayName: 'Alex Rivera', formerMember: true },
                ...decisive,
              }),
            ],
          }),
        ),
    ],
  ]
  const sheet = () =>
    document.querySelector<HTMLDialogElement>('dialog[aria-labelledby="rs-filters-title"]')
  const filtersButton = (w: { find: (s: string) => { element: Element } }) =>
    w.find('.rs-filterbar button[aria-haspopup="dialog"]').element as HTMLButtonElement
  async function open(path: string) {
    const w = await mountAt(path, () => json(200, decisiveSummary), true, routes)
    filtersButton(w).click()
    await flushPromises()
    return w
  }
  const radio = (label: string) =>
    [...sheet()!.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(
      (b) => b.textContent!.trim() === label,
    )!
  async function choose(input: string, option: string) {
    const el = sheet()!.querySelector<HTMLInputElement>(`#${input}`)!
    el.dispatchEvent(new Event('focus'))
    await flushPromises()
    const li = [...sheet()!.querySelectorAll('[role="option"]')].find(
      (o) => o.textContent!.trim() === option,
    )!
    li.dispatchEvent(new MouseEvent('mousedown'))
    await flushPromises()
  }

  it('applies format, saved deck, and archetypes to the URL on Show results', async () => {
    const w = await open('/results')
    expect(sheet()!.hasAttribute('open')).toBe(true)
    // My results: no Player filter, and only my decks are offered.
    expect(sheet()!.querySelector('#rs-f-player')).toBeNull()
    expect(sheet()!.textContent).toContain('Team results also have a Player filter.')
    const deck = sheet()!.querySelector<HTMLSelectElement>('#rs-f-deck')!
    expect([...deck.options].map((o) => o.text)).toEqual([
      'All decks',
      'Rakdos Midrange · Pioneer',
      'Murktide · Modern',
    ])

    radio('Pioneer').click()
    await flushPromises()
    expect([...deck.options].map((o) => o.text)).toEqual(['All decks', 'Rakdos Midrange'])
    deck.selectedIndex = 1
    deck.dispatchEvent(new Event('change'))
    await choose('rs-f-own-input', 'Rakdos Midrange')
    await choose('rs-f-opp-input', 'Izzet Phoenix')
    // Archetypes come from the Pioneer catalog only.
    expect(sheet()!.textContent).not.toContain('Murktide ·')

    sheet()!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click()
    await flushPromises()
    expect(w.router.currentRoute.value.query).toEqual({
      format: 'pioneer',
      deck: ids.pioDeck,
      ownArchetype: ids.rakdos,
      opponentArchetype: ids.phoenix,
    })
    expect(sheet()).toBeNull()
    expect(document.activeElement).toBe(filtersButton(w))
    expect(w.text()).toContain(
      'Showing Pioneer · Rakdos Midrange · Rakdos Midrange · vs Izzet Phoenix',
    )
    w.unmount()
  })

  it('keeps the teammates switch on when filters are applied from the sheet (#422)', async () => {
    const w = await open('/results?view=team&includeTeammateGames=true')
    radio('Modern').click()
    await flushPromises()
    sheet()!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click()
    await flushPromises()
    expect(w.router.currentRoute.value.query).toEqual({
      view: 'team',
      format: 'modern',
      includeTeammateGames: 'true',
    })
    expect(w.get<HTMLInputElement>('input[role="switch"]').element.checked).toBe(true)
    const summaries = w.fetch.mock.calls
      .map(([u]) => u)
      .filter((u) => u.startsWith(`${TEAM_API}/reports/summary`))
    expect(summaries.at(-1)).toContain('format=modern')
    expect(summaries.at(-1)).toContain('includeTeammateGames=true')
    w.unmount()
  })

  it('offers Unknown but never Create, and drops choices from another format', async () => {
    const w = await open(
      `/results?format=modern&deck=${ids.modDeck}&opponentArchetype=${ids.murktide}`,
    )
    const input = () => sheet()!.querySelector<HTMLInputElement>('#rs-f-own-input')!
    input().value = 'Brand new'
    input().dispatchEvent(new Event('input'))
    await flushPromises()
    expect(sheet()!.textContent).not.toContain('Create')

    radio('Pioneer').click()
    await flushPromises()
    expect(sheet()!.querySelector<HTMLSelectElement>('#rs-f-deck')!.selectedIndex).toBe(0)
    expect(sheet()!.querySelector('#rs-f-opp-input')).not.toBeNull() // the chip is gone
    // Opposing archetype offers Unknown; own archetype doesn't.
    expect([...sheet()!.querySelectorAll('.mt-unknown-link')]).toHaveLength(1)
    sheet()!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click()
    await flushPromises()
    expect(w.router.currentRoute.value.query).toEqual({ format: 'pioneer' })
    w.unmount()
  })

  it('discards edits on Close, and Clear all keeps only the view', async () => {
    const w = await open('/results?view=team&format=pioneer')
    radio('Modern').click()
    await flushPromises()
    sheet()!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click()
    await flushPromises()
    expect(sheet()).toBeNull()
    expect(w.router.currentRoute.value.query).toEqual({ view: 'team', format: 'pioneer' })
    expect(document.activeElement).toBe(filtersButton(w))

    filtersButton(w).click()
    await flushPromises()
    expect(radio('Pioneer').getAttribute('aria-checked')).toBe('true')
    ;[...sheet()!.querySelectorAll('button')]
      .find((b) => b.textContent!.includes('Clear all'))!
      .click()
    await flushPromises()
    expect(w.router.currentRoute.value.query).toEqual({ view: 'team' })
    w.unmount()
  })

  it('lists players in the team view, former members included, and moves format with arrows', async () => {
    const w = await open('/results?view=team')
    const player = sheet()!.querySelector<HTMLSelectElement>('#rs-f-player')!
    expect([...player.options].map((o) => o.text)).toEqual([
      'All players',
      'Alex Rivera · former member',
    ])
    // Team results offer teammates' decks too.
    expect(sheet()!.querySelector('#rs-f-deck')!.textContent).toContain(
      'Alex Phoenix · Pioneer · Alex',
    )
    expect(
      w.fetch.mock.calls.some(([u]) =>
        String(u).startsWith(`${TEAM_API}/reports/players?view=team`),
      ),
    ).toBe(true)

    radio('All').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    await flushPromises()
    expect(radio('Pioneer').getAttribute('aria-checked')).toBe('true')
    expect(document.activeElement).toBe(radio('Pioneer'))

    player.selectedIndex = 1
    player.dispatchEvent(new Event('change'))
    sheet()!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click()
    await flushPromises()
    expect(w.router.currentRoute.value.query).toEqual({
      view: 'team',
      format: 'pioneer',
      player: ids.alex,
    })
    w.unmount()
  })

  it('names each archetype option with its format when no format is chosen, and closes on Esc', async () => {
    const w = await open('/results')
    const input = sheet()!.querySelector<HTMLInputElement>('#rs-f-own-input')!
    input.dispatchEvent(new Event('focus'))
    await flushPromises()
    const options = [...sheet()!.querySelectorAll('#rs-f-own-list [role="option"]')].map((o) =>
      o.textContent!.trim(),
    )
    expect(options).toEqual([
      'Murktide · Modern',
      'Rakdos Midrange · Pioneer',
      'Izzet Phoenix · Pioneer',
    ])
    // Esc closes the native dialog, which fires close: the sheet goes and focus returns.
    sheet()!.close()
    sheet()!.dispatchEvent(new Event('close'))
    await flushPromises()
    expect(sheet()).toBeNull()
    expect(document.activeElement).toBe(filtersButton(w))
    w.unmount()
  })

  it('names an archetype filter chosen without a format', async () => {
    const w = await mountAt(
      `/results?opponentArchetype=${ids.murktide}`,
      () => json(200, decisiveSummary),
      false,
      routes,
    )
    expect(w.text()).toContain('Showing vs Murktide')
    w.unmount()
  })

  it('names the Unknown opponent filter', async () => {
    const w = await mountAt(
      '/results?opponentArchetype=unknown',
      () => json(200, decisiveSummary),
      false,
      routes,
    )
    expect(w.text()).toContain('Showing vs Unknown archetype')
    w.unmount()
  })

  it('says when the archetypes could not load, and retries in place', async () => {
    let down = true
    const archetypes = routes.find(([prefix]) => prefix === `${TEAM_API}/archetypes`)![1]
    const flaky: Route[] = [
      [`${TEAM_API}/archetypes`, (url) => (down ? json(500, {}) : archetypes(url))],
      ...routes,
    ]
    const w = await mountAt(
      '/results?format=pioneer',
      () => json(200, decisiveSummary),
      true,
      flaky,
    )
    filtersButton(w).click()
    await flushPromises()
    const alert = () => sheet()!.querySelector('[role="alert"]')
    expect(alert()!.textContent).toContain("Couldn't load the archetypes")
    down = false
    alert()!.querySelector('button')!.click()
    await flushPromises()
    expect(alert()).toBeNull()
    expect(document.activeElement?.textContent).toContain('Choices only list')
    w.unmount()
  })

  it("says when one format's archetypes could not load, and adds them on a retry (#610)", async () => {
    const archetypes = routes.find(([prefix]) => prefix === `${TEAM_API}/archetypes`)![1]
    let down = true
    const flaky: Route[] = [
      [
        `${TEAM_API}/archetypes`,
        (url) => (down && url.includes('format=modern') ? json(500, {}) : archetypes(url)),
      ],
      ...routes,
    ]
    const w = await mountAt('/results', () => json(200, decisiveSummary), true, flaky)
    filtersButton(w).click()
    await flushPromises()
    const alert = () => sheet()!.querySelector('[role="alert"]')
    const retry = async () => {
      const button = alert()!.querySelector('button')!
      button.focus()
      button.click()
      await flushPromises()
    }
    const options = (id: string) =>
      [...sheet()!.querySelectorAll(`#${id} [role="option"]`)].map((o) => o.textContent!.trim())
    const chips = () =>
      [...sheet()!.querySelectorAll('.mt-selection__text')].map((c) => c.textContent)
    const pioneer = ['Rakdos Midrange · Pioneer', 'Izzet Phoenix · Pioneer']

    expect(alert()!.textContent).toContain("Couldn't load the archetypes")
    expect(options('rs-f-own-list')).toEqual(pioneer)
    await choose('rs-f-own-input', 'Rakdos Midrange · Pioneer')
    const deck = sheet()!.querySelector<HTMLSelectElement>('#rs-f-deck')!
    deck.value = ids.pioDeck
    deck.dispatchEvent(new Event('change'))

    await retry() // fails again
    expect(document.activeElement?.textContent).toContain('Choices only list')
    expect(alert()!.textContent).toContain("Couldn't load the archetypes")
    expect(options('rs-f-opp-list')).toEqual(pioneer)
    expect(chips()).toEqual(['Rakdos Midrange'])

    down = false
    await retry()
    expect(alert()).toBeNull()
    expect(options('rs-f-opp-list')).toEqual(['Murktide · Modern', ...pioneer])
    expect(chips()).toEqual(['Rakdos Midrange'])
    expect(deck.value).toBe(ids.pioDeck)
    expect(radio('All').getAttribute('aria-checked')).toBe('true')
    expect(document.activeElement?.textContent).toContain('Choices only list')

    const opponent = sheet()!.querySelector<HTMLInputElement>('#rs-f-opp-input')!
    opponent.value = 'Zzz'
    opponent.dispatchEvent(new Event('input'))
    await flushPromises()
    expect(sheet()!.querySelector('.mt-listbox__empty')!.textContent!.trim()).toBe(
      'No archetype matches “Zzz”.',
    )
    w.unmount()
  })

  it('leaves focus where the player moved it while the archetypes were retried (#610)', async () => {
    const archetypes = routes.find(([prefix]) => prefix === `${TEAM_API}/archetypes`)![1]
    let answer: ((response: Response) => void) | undefined
    const slow: Route[] = [
      [
        `${TEAM_API}/archetypes`,
        (url) =>
          url.includes('format=modern')
            ? new Promise<Response>((resolve) => (answer = resolve))
            : archetypes(url),
      ],
      ...routes,
    ]
    const w = await mountAt('/results', () => json(200, decisiveSummary), true, slow)
    filtersButton(w).click()
    await flushPromises()
    answer!(json(500, {}))
    await flushPromises()
    sheet()!.querySelector<HTMLButtonElement>('[role="alert"] button')!.click()
    await flushPromises()
    sheet()!.querySelector<HTMLElement>('#rs-f-deck')!.focus()
    answer!(json(200, { archetypes: catalogs.modern }))
    await flushPromises()
    expect(sheet()!.querySelector('[role="alert"]')).toBeNull()
    expect(document.activeElement?.id).toBe('rs-f-deck')
    w.unmount()
  })

  it('says nothing matches, in either archetype field, only once every list has loaded (#599)', async () => {
    const archetypes = routes.find(([prefix]) => prefix === `${TEAM_API}/archetypes`)![1]
    let modern: (() => void) | undefined
    let modernDown = true
    const slow: Route[] = [
      [
        `${TEAM_API}/archetypes`,
        async (url) => {
          if (!url.includes('format=modern')) return archetypes(url)
          await new Promise<void>((resolve) => (modern = resolve))
          return modernDown ? json(500, {}) : archetypes(url)
        },
      ],
      ...routes,
    ]
    const w = await mountAt('/results', () => json(200, decisiveSummary), true, slow)
    filtersButton(w).click()
    await flushPromises()
    const type = async () => {
      for (const id of ['rs-f-own-input', 'rs-f-opp-input']) {
        const input = sheet()!.querySelector<HTMLInputElement>(`#${id}`)!
        input.value = 'Zzz'
        input.dispatchEvent(new Event('input'))
      }
      await flushPromises()
    }
    const lines = () =>
      [...sheet()!.querySelectorAll('.mt-listbox__empty')].map((p) => p.textContent!.trim())
    await type()
    expect(lines()).toEqual([])
    modern!() // Modern fails, so the other formats' lists can't speak for it
    await flushPromises()
    expect(lines()).toEqual([])

    modernDown = false
    radio('Modern').click()
    await flushPromises()
    expect(lines()).toEqual([])
    modern!()
    await flushPromises()
    expect(lines()).toEqual(Array(2).fill('No Modern archetype matches “Zzz”.'))
    radio('Standard').click() // loaded, and empty
    await flushPromises()
    expect(lines()).toEqual(Array(2).fill('No Standard archetype matches “Zzz”.'))
    w.unmount()
  })

  it('says nothing about a list that failed, is still loading, or answers for an old format (#599)', async () => {
    const archetypes = routes.find(([prefix]) => prefix === `${TEAM_API}/archetypes`)![1]
    const held = new Map<string, (down?: boolean) => void>()
    const slow: Route[] = [
      [
        `${TEAM_API}/archetypes`,
        async (url) => {
          const format = new URL(url, 'http://x').searchParams.get('format')!
          const down = await new Promise<boolean>((r) => held.set(format, (d = false) => r(d)))
          return down ? json(500, {}) : archetypes(url)
        },
      ],
      ...routes,
    ]
    const w = await mountAt('/results', () => json(200, decisiveSummary), true, slow)
    filtersButton(w).click()
    await flushPromises()
    for (const id of ['rs-f-own-input', 'rs-f-opp-input']) {
      const input = sheet()!.querySelector<HTMLInputElement>(`#${id}`)!
      input.value = 'Zzz'
      input.dispatchEvent(new Event('input'))
    }
    const lines = () =>
      [...sheet()!.querySelectorAll('.mt-listbox__empty')].map((p) => p.textContent!.trim())
    const choose = async (name: string) => {
      radio(name).click()
      await flushPromises()
    }
    const answer = async (format: string) => {
      held.get(format)!()
      await flushPromises()
    }

    for (const fail of held.values()) fail(true)
    await flushPromises()
    expect(sheet()!.textContent).toContain("Couldn't load the archetypes")
    expect(lines()).toEqual([])

    await choose('Pioneer')
    await answer('pioneer')
    expect(lines()).toEqual(Array(2).fill('No Pioneer archetype matches “Zzz”.'))
    await choose('Modern') // from a loaded format to one still loading
    expect(lines()).toEqual([])
    await choose('Standard')
    await answer('modern') // too late: Standard is chosen, and still loading
    expect(lines()).toEqual([])
    await answer('standard')
    expect(lines()).toEqual(Array(2).fill('No Standard archetype matches “Zzz”.'))
    w.unmount()
  })

  it('keeps a deck filter when the format changes before the deck list loads', async () => {
    const noDecks: Route[] = [[`${TEAM_API}/decks`, () => json(500, {})], ...routes]
    const w = await mountAt(
      `/results?deck=${ids.pioDeck}`,
      () => json(200, decisiveSummary),
      true,
      noDecks,
    )
    filtersButton(w).click()
    await flushPromises()
    // The chosen deck isn't in the (failed) list, so the select still shows it is set.
    const deck = sheet()!.querySelector<HTMLSelectElement>('#rs-f-deck')!
    expect(deck.options[deck.selectedIndex]!.text.trim()).toBe('Selected deck')
    radio('Pioneer').click()
    await flushPromises()
    sheet()!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click()
    await flushPromises()
    expect(w.router.currentRoute.value.query).toEqual({ format: 'pioneer', deck: ids.pioDeck })
    w.unmount()
  })

  it('drops a deck from another format on Show results once the deck list has loaded', async () => {
    let release: () => void = () => {}
    const slowDecks: Route[] = [
      [
        `${TEAM_API}/decks`,
        async (url) => {
          await new Promise<void>((resolve) => (release = resolve))
          return routes[0]![1](url)
        },
      ],
      ...routes,
    ]
    const w = await mountAt(
      `/results?deck=${ids.modDeck}`,
      () => json(200, decisiveSummary),
      true,
      slowDecks,
    )
    filtersButton(w).click()
    await flushPromises()
    radio('Pioneer').click()
    release()
    await flushPromises()
    sheet()!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click()
    await flushPromises()
    expect(w.router.currentRoute.value.query).toEqual({ format: 'pioneer' })
    w.unmount()
  })

  it('drops an archetype chosen under another format, even before its catalog loads', async () => {
    let release: () => void = () => {}
    const archetypes = routes.find(([prefix]) => prefix === `${TEAM_API}/archetypes`)![1]
    const slow: Route[] = [
      [
        `${TEAM_API}/archetypes`,
        async (url) => {
          if (url.includes('format=modern'))
            await new Promise<void>((resolve) => (release = resolve))
          return archetypes(url)
        },
      ],
      ...routes,
    ]
    const w = await mountAt(
      `/results?format=modern&opponentArchetype=${ids.murktide}`,
      () => json(200, decisiveSummary),
      true,
      slow,
    )
    filtersButton(w).click()
    await flushPromises()
    radio('Pioneer').click()
    release()
    await flushPromises()
    sheet()!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click()
    await flushPromises()
    expect(w.router.currentRoute.value.query).toEqual({ format: 'pioneer' })
    w.unmount()
  })

  it('drops an archetype on Show results once a late catalog shows it is from another format', async () => {
    let release: () => void = () => {}
    const archetypes = routes.find(([prefix]) => prefix === `${TEAM_API}/archetypes`)![1]
    const slow: Route[] = [
      [
        `${TEAM_API}/archetypes`,
        async (url) => {
          if (url.includes('format=modern'))
            await new Promise<void>((resolve) => (release = resolve))
          return archetypes(url)
        },
      ],
      ...routes,
    ]
    // No format: the sheet loads every catalog, and Modern's answers only after Pioneer is chosen.
    const w = await mountAt(
      `/results?ownArchetype=${ids.murktide}&opponentArchetype=unknown`,
      () => json(200, decisiveSummary),
      true,
      slow,
    )
    filtersButton(w).click()
    await flushPromises()
    radio('Pioneer').click()
    release()
    await flushPromises()
    sheet()!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click()
    await flushPromises()
    expect(w.router.currentRoute.value.query).toEqual({
      format: 'pioneer',
      opponentArchetype: 'unknown',
    })
    w.unmount()
  })

  it('says when the players could not load, and retries in place', async () => {
    let down = true
    const players = routes.find(([prefix]) => prefix === `${TEAM_API}/reports/players`)![1]
    const flaky: Route[] = [
      [`${TEAM_API}/reports/players`, (url) => (down ? json(500, {}) : players(url))],
      ...routes,
    ]
    const w = await mountAt('/results?view=team', () => json(200, decisiveSummary), true, flaky)
    filtersButton(w).click()
    await flushPromises()
    const alert = () => sheet()!.querySelector('[role="alert"]')
    expect(alert()!.textContent).toContain("Couldn't load the players")
    down = false
    alert()!.querySelector('button')!.click()
    await flushPromises()
    expect(alert()).toBeNull()
    expect(document.activeElement?.id).toBe('rs-f-player')
    const player = sheet()!.querySelector<HTMLSelectElement>('#rs-f-player')!
    expect([...player.options].map((o) => o.text.trim())).toContain('Alex Rivera · former member')
    w.unmount()
  })

  it('closes without applying when the URL changes under the open sheet', async () => {
    const w = await open('/results')
    radio('Modern').click()
    await w.router.push(teamRoute('/results?view=team'))
    await flushPromises()
    expect(sheet()).toBeNull()
    expect(w.router.currentRoute.value.query).toEqual({ view: 'team' })
    w.unmount()
  })

  it('keeps the chosen player named while the player list reloads', async () => {
    let release: () => void = () => {}
    const players = routes.find(([prefix]) => prefix === `${TEAM_API}/reports/players`)![1]
    const slowPlayers: Route[] = [
      [
        `${TEAM_API}/reports/players`,
        async (url) => {
          if (url.includes('format=modern'))
            await new Promise<void>((resolve) => (release = resolve))
          return players(url)
        },
      ],
      ...routes,
    ]
    const w = await mountAt(
      `/results?view=team&player=${ids.alex}`,
      () => json(200, decisiveSummary),
      true,
      slowPlayers,
    )
    filtersButton(w).click()
    await flushPromises()
    const player = () => sheet()!.querySelector<HTMLSelectElement>('#rs-f-player')!
    const chosen = () => player().options[player().selectedIndex]!.text.trim()
    expect(chosen()).toBe('Alex Rivera · former member')
    radio('Modern').click()
    await flushPromises()
    expect(chosen()).toBe('Alex Rivera · former member')
    release()
    await flushPromises()
    w.unmount()
  })

  it('wraps arrow keys around the format options', async () => {
    const w = await open('/results?format=pioneer')
    radio('Pioneer').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
    )
    await flushPromises()
    expect(radio('All').getAttribute('aria-checked')).toBe('true')
    expect(document.activeElement).toBe(radio('All'))
    w.unmount()
  })
})

describe('results: platform and play context filters (#639)', () => {
  type Results = Awaited<ReturnType<typeof mountAt>>
  let mounted: Results | null = null
  afterEach(() => {
    mounted?.unmount()
    mounted = null
  })
  const open = async (
    path: string,
    {
      on = true,
      summary = () => json(200, decisiveSummary),
    }: { on?: boolean; summary?: Parameters<typeof mountAt>[1] } = {},
  ) => (mounted = await mountAt(path, summary, true, [], { matchDetails: on }))
  const openFilters = async (path: string, on = true) => {
    const w = await open(path, { on })
    await w.get('.rs-filterbar button').trigger('click')
    await flushPromises()
    return w
  }
  const showing = (w: Results) => w.get('.rs-filterbar [role="status"]').text()
  const query = (w: Results) => w.router.currentRoute.value.query
  /** What each report and the match list were asked for, as [platform, context]. */
  const asked = (w: Results) =>
    w.fetch.mock.calls
      .map(([url]) => new URL(url, 'http://x'))
      .filter(({ pathname }) => /\/(reports\/\w+|matches)$/.test(pathname))
      .map(({ searchParams }) => [searchParams.get('platform'), searchParams.get('context')])
  const chosen = (w: Results, id: string) =>
    w.get<HTMLSelectElement>(id).element.selectedOptions[0]!.text.trim()

  it.each(['my', 'team'])('offers both after Opposing archetype in %s results', async (view) => {
    const w = await openFilters(`/results?view=${view}`)
    const labels = w.findAll('dialog .mt-label').map((l) => l.text())
    expect(labels.slice(-3)).toEqual(['Opposing archetype', 'Platform', 'Play context'])
    const options = (id: string) => w.findAll(`${id} option`).map((o) => o.text())
    expect(options('#rs-f-platform')).toEqual([
      'All platforms',
      'Paper',
      'Magic Online',
      'Magic Arena',
      'Not set',
    ])
    expect(options('#rs-f-context')).toEqual([
      'All play contexts',
      'Testing',
      'League or ladder',
      'Tournament',
      'Not set',
    ])
    expect(chosen(w, '#rs-f-platform')).toBe('All platforms')
    expect(chosen(w, '#rs-f-context')).toBe('All play contexts')
  })

  it('puts the choices in the URL and asks every report and the match list for them', async () => {
    const w = await openFilters('/results?view=team')
    await w.get('#rs-f-platform').setValue('magic_online')
    await w.get('#rs-f-context').setValue('not_set')
    w.fetch.mockClear()
    await w.get('dialog form').trigger('submit')
    await flushPromises()
    expect(query(w)).toEqual({ view: 'team', platform: 'magic_online', context: 'not_set' })
    // Summary, opposing archetypes, players, and recent matches.
    expect(asked(w)).toEqual(Array(4).fill(['magic_online', 'not_set']))
  })

  it("narrows the sheet's Player choices by the values picked so far", async () => {
    const w = await openFilters('/results?view=team')
    w.fetch.mockClear()
    await w.get('#rs-f-platform').setValue('paper')
    await w.get('#rs-f-context').setValue('testing')
    await flushPromises()
    const calls = w.fetch.mock.calls.map(([url]) => url)
    expect(calls.at(-1)).toContain(`${TEAM_API}/reports/players?`)
    expect(asked(w).at(-1)).toEqual(['paper', 'testing'])
  })

  it('closes the sheet and drops both when the flag goes off while it is open', async () => {
    const w = await openFilters('/results?platform=paper')
    const answer = w.fetch.getMockImplementation()!
    w.fetch.mockClear()
    w.fetch.mockImplementation(async (url) =>
      url === `${TEAM_API}/bootstrap` ? json(200, buildBootstrap()) : answer(url),
    )
    await refreshSession()
    await flushPromises()
    expect(w.find('dialog').exists()).toBe(false)
    expect(showing(w)).toBe('All formats, all decks')
    expect(new Set(asked(w).map(String))).toEqual(new Set([',']))
    expect(w.text()).not.toContain('Some filters were removed')
  })

  it('opens a link with them chosen, and names them last in "Showing"', async () => {
    const w = await openFilters(
      '/results?opponentArchetype=unknown&platform=paper&context=tournament',
    )
    expect(showing(w)).toBe('Showing vs Unknown archetype · Paper · Tournament')
    expect(w.get('.rs-stat').text()).toContain('vs Unknown archetype · Paper · Tournament')
    expect(chosen(w, '#rs-f-platform')).toBe('Paper')
    expect(chosen(w, '#rs-f-context')).toBe('Tournament')
    expect(new Set(asked(w).map(String))).toEqual(new Set(['paper,tournament']))
  })

  it('takes both out of the URL when set back to "All", without a notice', async () => {
    const w = await openFilters('/results?format=modern&platform=paper&context=testing')
    await w.get('#rs-f-platform option').setValue()
    await w.get('#rs-f-context option').setValue()
    expect(chosen(w, '#rs-f-platform')).toBe('All platforms')
    expect(chosen(w, '#rs-f-context')).toBe('All play contexts')
    await w.get('dialog form').trigger('submit')
    await flushPromises()
    expect(query(w)).toEqual({ format: 'modern' })
    expect(w.text()).not.toContain('Some filters were removed')
  })

  it('says which one is not set', async () => {
    const w = await open('/results?platform=not_set&context=not_set')
    expect(showing(w)).toBe('Showing Platform not set · Play context not set')
  })

  it('clears both with "Clear all filters"', async () => {
    const w = await openFilters('/results?platform=paper&context=testing')
    await w.get('dialog form > button[type="button"]').trigger('click')
    await flushPromises()
    expect(query(w)).toEqual({})
    expect(showing(w)).toBe('All formats, all decks')
  })

  it('never shows the numbers of the platform chosen before', async () => {
    let answerPaper!: (res: Response) => void
    const w = await open('/results?platform=paper', {
      summary: (url) =>
        url.includes('platform=paper')
          ? new Promise<Response>((resolve) => (answerPaper = resolve))
          : json(200, buildSummary({ wins: 2, losses: 1 })),
    })
    await w.router.push({ query: { platform: 'magic_arena' } })
    await flushPromises()
    answerPaper(json(200, buildSummary({ wins: 9, losses: 0 })))
    await flushPromises()
    expect(w.get('.rs-stat').text()).toContain('2–1–0')
  })

  it('drops an unknown value with the usual notice, and keeps the other one', async () => {
    const w = await open('/results?platform=webcam&context=testing')
    expect(w.get('.mt-alert--info').text()).toContain('Some filters were removed')
    expect(query(w)).toEqual({ context: 'testing' })
    expect(new Set(asked(w).map(String))).toEqual(new Set([',testing']))
  })

  it.each(['platform=paper&context=testing', 'platform=webcam&context=x'])(
    'with the flag off, has no selects and ignores a link with %s without a notice',
    async (link) => {
      const w = await openFilters(`/results?${link}`, false)
      expect(w.find('dialog').exists()).toBe(true)
      expect(w.find('#rs-f-platform').exists()).toBe(false)
      expect(w.find('#rs-f-context').exists()).toBe(false)
      expect(new Set(asked(w).map(String))).toEqual(new Set([',']))
      expect(showing(w)).toBe('All formats, all decks')
      expect(w.text()).not.toContain('Some filters were removed')
    },
  )
})

describe('results: every team report is a game between teammates (#744)', () => {
  const TEAM_B = '00000000-0000-4000-8000-0000000000bb'
  const items = [match('t1', true), match('t2', false)]
  const mountOnly = (
    path: string,
    {
      excluded = 2,
      matches = () => json(200, buildMatchList({ items })),
      bootstrap = () => json(200, bootstrapFixture),
    } = {},
  ) =>
    mountAt(
      path,
      (url) =>
        url.includes('includeTeammateGames=true')
          ? json(200, buildSummary({ wins: 1, losses: 1 }))
          : json(200, buildSummary({ excludedTeammateGames: excluded })),
      true,
      [
        [`${TEAM_API}/matches`, matches],
        [`${TEAM_API}/bootstrap`, bootstrap],
        [`/api/v1/teams/${TEAM_B}/bootstrap`, bootstrap],
      ],
    )
  type Page = Awaited<ReturnType<typeof mountOnly>>
  const regions = (w: Page) => w.findAll('[role="region"]').map((r) => r.attributes('aria-label'))

  it.each([
    ['/results?view=team', 'Only games between teammates so far'],
    ['/results?view=team&format=modern', 'Only games between teammates for these filters'],
  ])('at %s says "%s", then only Recent matches', async (path, title) => {
    const w = await mountOnly(path)
    expect(w.get('p.mt-hint__title').text()).toBe(title)
    expect(w.get('.mt-hint .mt-help').text()).toBe(
      'Turn on “Include games between teammates” to count them.',
    )
    expect(w.find('.mt-hint button, .mt-hint a').exists()).toBe(false)
    expect(w.text()).not.toMatch(/No matches (yet|for these filters)/)
    expect(regions(w)).toEqual(['Recent matches (team)'])
    expect(w.findAll('.rs-page tbody tr')).toHaveLength(2)
    expect(w.find('.rs-stat').exists()).toBe(false)
    w.unmount()
  })

  it.each([
    ['/results?view=team', 'No matches yet'],
    ['/results?view=team&format=modern', 'No matches for these filters'],
  ])('at %s still says "%s" when nothing was left out', async (path, title) => {
    const w = await mountOnly(path, { excluded: 0 })
    expect(w.text()).toContain(title)
    expect(w.text()).not.toContain('Only games between teammates')
    expect(regions(w)).toEqual([])
    w.unmount()
  })

  it('shows the numbers when the switch goes on, with focus still on it, and the text when it goes off', async () => {
    const w = await mountOnly('/results?view=team')
    const input = w.get<HTMLInputElement>('input[role="switch"]')
    input.element.focus()
    await input.setValue(true)
    await flushPromises()
    expect(w.get('.rs-stat').text()).toContain('2 reports')
    expect(w.find('.mt-hint').exists()).toBe(false)
    expect(regions(w)).toContain('Players (team)')
    expect(document.activeElement).toBe(input.element)
    await input.setValue(false)
    await flushPromises()
    expect(w.get('.mt-hint__title').text()).toBe('Only games between teammates so far')
    expect(document.activeElement).toBe(input.element)
    w.unmount()
  })

  it('offers Try again when Recent matches fails', async () => {
    let fail = true
    const w = await mountOnly('/results?view=team', {
      matches: () => (fail ? json(500, {}) : json(200, buildMatchList({ items }))),
    })
    expect(w.get('.rs-grid [role="alert"]').text()).toContain("Some tables couldn't load.")
    fail = false
    await w.get('.rs-grid [role="alert"] button').trigger('click')
    await flushPromises()
    expect(regions(w)).toEqual(['Recent matches (team)'])
    w.unmount()
  })

  const filterLine = (w: Page) => w.get('.rs-filterbar').text()

  it('names the filtered player from Recent matches, in the filter line and the Filters sheet', async () => {
    const w = await mountOnly('/results?view=team&player=m2')
    expect(filterLine(w)).toContain('Showing Alex Rivera')
    const asked = () => w.fetch.mock.calls.map(([url]) => url)
    const before = asked()
    await w.get('.rs-filterbar button[aria-haspopup="dialog"]').trigger('click')
    await flushPromises()
    const select = w.get<HTMLSelectElement>('#rs-f-player').element
    expect(select.selectedOptions[0]!.text.trim()).toBe('Alex Rivera')
    const pickLists = [
      '/decks',
      '/archetypes?format=modern',
      '/archetypes?format=standard',
      '/archetypes?format=pioneer',
      '/reports/players?view=team',
    ]
    expect(asked()).toEqual([...before, ...pickLists.map((path) => TEAM_API + path)])
    w.unmount()
  })

  it('keeps the filtered name when another filter leaves no rows to read it from', async () => {
    let list = items
    const w = await mountOnly('/results?view=team&player=m2', {
      matches: () => json(200, buildMatchList({ items: list })),
    })
    expect(filterLine(w)).toContain('Showing Alex Rivera')
    list = []
    await w.router.push(teamRoute('/results?view=team&player=m2&format=modern'))
    await flushPromises()
    expect(w.text().replace(filterLine(w), '')).not.toContain('Alex Rivera')
    expect(filterLine(w)).toContain('Showing Alex Rivera · Modern')
    w.unmount()
  })

  it('follows a new name in the Players report, though Recent matches still has the old one', async () => {
    let displayName = 'Alex Rivera'
    const w = await mountAt(
      '/results?view=team&player=m2',
      () => json(200, decisiveSummary),
      true,
      [
        [`${TEAM_API}/matches`, () => json(200, buildMatchList({ items }))],
        [
          `${TEAM_API}/reports/players`,
          () => {
            const player = { membershipId: 'm2', displayName, formerMember: false }
            return json(200, buildPlayers({ rows: [buildPlayerRow({ player, ...decisive })] }))
          },
        ],
      ],
    )
    expect(filterLine(w)).toContain('Showing Alex Rivera')
    displayName = 'Alex Moreno'
    await w.get('input[role="switch"]').setValue(true)
    await flushPromises()
    expect(filterLine(w)).toContain('Showing Alex Moreno')
    w.unmount()
  })

  it('says "Selected player" in both places when no loaded data has the name', async () => {
    const w = await mountOnly('/results?view=team&player=m9')
    expect(filterLine(w)).toContain('Showing Selected player')
    await w.get('.rs-filterbar button[aria-haspopup="dialog"]').trigger('click')
    await flushPromises()
    const select = w.get<HTMLSelectElement>('#rs-f-player').element
    expect(select.selectedOptions[0]!.text.trim()).toBe('Selected player')
    w.unmount()
  })

  it.each([
    ['the account changes', () => refreshSession()],
    [
      'another team opens',
      async (w: Page) => {
        await loadSession(TEAM_B) // the router guard does this in the app
        await w.router.push(`/t/${TEAM_B}/results?view=team&player=m2`)
      },
    ],
  ])('forgets a name from Recent matches when %s', async (_what, change) => {
    let known = true
    const other = buildBootstrap({
      viewer: { membershipId: '22222222-2222-4222-8222-222222222222' },
    })
    const w = await mountOnly('/results?view=team&player=m2', {
      matches: () => json(200, buildMatchList({ items: known ? items : [] })),
      bootstrap: () => json(200, other),
    })
    expect(filterLine(w)).toContain('Showing Alex Rivera')
    known = false
    await change(w)
    await flushPromises()
    expect(filterLine(w)).toContain('Showing Selected player')
    expect(w.text()).not.toContain('Alex Rivera')
    w.unmount()
  })

  it('stays quiet about a table it does not show', async () => {
    const w = await mountAt(
      '/results?view=team',
      () => json(200, buildSummary({ excludedTeammateGames: 2 })),
      true,
      [
        [`${TEAM_API}/reports/players`, () => json(500, {})],
        [`${TEAM_API}/matches`, () => json(200, buildMatchList({ items }))],
      ],
    )
    expect(w.text()).not.toContain("Some tables couldn't load.")
    w.unmount()
  })
})

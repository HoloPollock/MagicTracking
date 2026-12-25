// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import type { MatchupGroup } from '../../../shared/contracts/reports'
import App from '../../../src/App.vue'
import { createAppRouter } from '../../../src/router'
import { buildMatchList } from '../../builders/matches'
import {
  buildMatchupRow,
  buildMatchups,
  buildPlayerRow,
  buildPlayers,
  buildSummary,
} from '../../builders/reports'
import { buildSeason, buildSeasonList } from '../../builders/seasons'
import { API_PREFIX, teamRoute, withFlags } from './session-fixture'

const uid = (n: number) => `5ea50000-0000-4000-8000-00000000000${n}`
const ARCHETYPE = 'a1000000-0000-4000-8000-000000000001'
const SPRING = buildSeason({ id: uid(1) })
const SUMMER = buildSeason({
  id: uid(2),
  name: 'Summer',
  startsOn: '2027-06-01',
  endsOn: null,
  lastDay: null,
  status: 'upcoming',
})
const JUNE_JULY = buildSeason({ ...SUMMER, endsOn: '2027-07-31', lastDay: '2027-07-31' })
const WINTER = buildSeason({
  id: uid(3),
  name: 'Winter',
  startsOn: '2027-01-04',
  endsOn: '2027-02-28',
  lastDay: '2027-02-28',
  status: 'ended',
})
const RCQ = buildSeason({ id: uid(4), format: 'pioneer', name: 'RCQ season' })
const SEASONS = [SPRING, WINTER, SUMMER, RCQ]
const GONE = uid(9)

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const down = () => json(503, { error: { code: 'unavailable', message: 'x', requestId: 'r' } })
const list = (seasons = SEASONS) => json(200, buildSeasonList({ seasons }))

interface Setup {
  on?: boolean
  seasons?: () => Response | Promise<Response>
  played?: boolean
  excluded?: number
}
async function results(
  path: string,
  { on = true, seasons = () => list(), played = true, excluded }: Setup = {},
) {
  await withFlags({ seasons: on })
  const summary = buildSummary({
    ...(played && { wins: 5, losses: 2 }),
    ...(excluded && { excludedTeammateGames: excluded }),
  })
  const calls: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    const call = url.replace(API_PREFIX, '')
    calls.push(call)
    const { pathname, searchParams } = new URL(call, 'http://x')
    if (pathname === '/seasons') return seasons()
    if (pathname === '/reports/summary') return json(200, summary)
    if (pathname === '/reports/matchups') {
      const groupBy = searchParams.get('groupBy') as MatchupGroup
      return json(200, buildMatchups({ groupBy, rows: [buildMatchupRow({ wins: 5, losses: 2 })] }))
    }
    if (pathname === '/reports/players') {
      return json(200, buildPlayers({ rows: [buildPlayerRow({ wins: 5, losses: 2 })] }))
    }
    if (pathname === '/matches') return json(200, buildMatchList())
    if (pathname === '/archetypes') return json(200, { archetypes: [] })
    return json(200, { decks: [] })
  })
  const router = createAppRouter(createMemoryHistory())
  await router.push(teamRoute(path))
  await router.isReady()
  const wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body })
  await flushPromises()
  const reports = () => calls.filter((c) => /^\/(reports|matches)/.test(c))
  return { wrapper, router, calls, reports, query: () => router.currentRoute.value.query }
}

const text = (el: Element | null | undefined) =>
  el?.textContent
    ?.replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() ?? ''
const page = () => document.querySelector('.rs-page')!
const showing = () => text(page().querySelector('.rs-filterbar [role="status"]'))
const sheet = () => document.querySelector('dialog[aria-labelledby="rs-filters-title"]')
const buttons = (name: string, root: ParentNode = page()) =>
  [...root.querySelectorAll('button')].filter((b) => text(b) === name)
const button = (name: string, root?: ParentNode) => buttons(name, root)[0]
async function press(name: string, root?: ParentNode) {
  button(name, root)!.click()
  await flushPromises()
}
const select = () => sheet()!.querySelector<HTMLSelectElement>('#rs-f-season')
const chosen = () => text(select()?.selectedOptions[0])
const help = () => text(sheet()!.querySelector('#rs-f-season-help[role="status"]'))
const seasonAsked = (call: string) => new URL(call, 'http://x').searchParams.get('season')

let mounted: { wrapper: { unmount(): void } } | null = null
const open = async (path: string, setup?: Setup) => (mounted = await results(path, setup))
async function openFilters(path: string, setup?: Setup) {
  const r = await open(path, setup)
  await press('Filters')
  return r
}

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})
afterEach(() => {
  mounted?.wrapper.unmount()
  mounted = null
  vi.unstubAllGlobals()
})

describe('results: a season in the URL (#650)', () => {
  it('shows all seasons without one, even while a season is running', async () => {
    const r = await open('/results?format=modern')
    expect(r.query()).toEqual({ format: 'modern' })
    expect(r.reports().some(seasonAsked)).toBe(false)
    expect(showing()).toBe('Showing Modern · All seasons')
    expect(button('Show all seasons')).toBeUndefined()
  })

  it('says nothing about seasons with no format, or in a format that has none', async () => {
    await open('/results')
    expect(showing()).toBe('All formats, all decks')
    mounted!.wrapper.unmount()
    await open('/results?format=standard')
    expect(showing()).toBe('Showing Standard')
  })

  it.each(['my', 'team'])('names it everywhere and sends it to every %s report', async (view) => {
    const r = await open(`/results?view=${view}&format=modern&season=${SPRING.id}`)
    expect(showing()).toBe('Showing Modern · Spring')
    expect(text(page().querySelector('.rs-stat'))).toContain('win rate · Modern · Spring')
    const captions = [...page().querySelectorAll('caption')]
      .map(text)
      .filter((c) => c.includes(' · '))
    expect(captions).toHaveLength(2)
    for (const caption of captions) expect(caption).toContain('Modern · Spring')
    expect(r.reports()).toHaveLength(4)
    for (const call of r.reports()) expect(seasonAsked(call)).toBe(SPRING.id)
  })

  it('keeps every other filter when all seasons are shown, and moves focus to Filters', async () => {
    const path = `/results?view=team&format=modern&opponentArchetype=${ARCHETYPE}&includeTeammateGames=true`
    const r = await open(`${path}&season=${SPRING.id}`)
    await press('Show all seasons')
    expect(r.query()).toEqual({
      view: 'team',
      format: 'modern',
      opponentArchetype: ARCHETYPE,
      includeTeammateGames: 'true',
    })
    expect(document.activeElement).toBe(button('Filters'))
    expect(seasonAsked(r.reports().at(-1)!)).toBeNull()
  })

  it('keeps the season between My and Team results, and Clear filters drops it', async () => {
    const r = await open(`/results?format=modern&season=${SPRING.id}`)
    await press('Team results')
    expect(r.query()).toEqual({ view: 'team', format: 'modern', season: SPRING.id })
    await press('Clear filters')
    expect(r.query()).toEqual({ view: 'team' })
  })

  it("adds the season's format when the link has none, before asking for numbers", async () => {
    const r = await open(`/results?season=${RCQ.id}`)
    expect(r.query()).toEqual({ format: 'pioneer', season: RCQ.id })
    expect(showing()).toBe('Showing Pioneer · RCQ season')
    for (const call of r.reports()) expect(call).toContain('format=pioneer')
    expect(text(page())).not.toContain('Some filters were removed')
  })

  it("keeps the rest of the link when it adds the season's format", async () => {
    const r = await open(`/results?view=team&includeTeammateGames=true&season=${RCQ.id}`)
    expect(r.query()).toEqual({
      view: 'team',
      includeTeammateGames: 'true',
      format: 'pioneer',
      season: RCQ.id,
    })
  })

  it('goes Back past a link it corrected', async () => {
    const r = await open('/results')
    await r.router.push(teamRoute(`/results?season=${RCQ.id}`))
    await flushPromises()
    expect(r.query()).toEqual({ format: 'pioneer', season: RCQ.id })
    r.router.back()
    await flushPromises()
    expect(r.query()).toEqual({})
  })

  it("drops another format's season with a notice, and never asks for its numbers", async () => {
    const r = await open(`/results?format=modern&season=${RCQ.id}`)
    expect(r.query()).toEqual({ format: 'modern' })
    expect(text(page())).toContain('Some filters were removed')
    expect(r.reports().length).toBeGreaterThan(0)
    expect(r.reports().some(seasonAsked)).toBe(false)
  })

  it('shows no numbers for a deleted season, and Show all seasons drops only the season', async () => {
    const r = await open(`/results?view=team&format=modern&season=${GONE}`)
    expect(showing()).toBe('Showing Modern · Deleted season')
    expect(text(page())).toContain('This season no longer exists')
    expect(page().querySelector('.rs-stat, table, [role="switch"], .mt-skeleton')).toBeNull()
    expect(r.reports()).toEqual([])
    expect(buttons('Show all seasons')).toHaveLength(1)
    await press('Show all seasons')
    expect(r.query()).toEqual({ view: 'team', format: 'modern' })
    expect(text(page().querySelector('.rs-stat'))).toContain('Modern · All seasons')
    expect(document.activeElement).toBe(button('Filters'))
  })

  it('waits for the seasons before showing numbers for one', async () => {
    let answer: (r: Response) => void = () => {}
    const seasons = () => new Promise<Response>((resolve) => (answer = resolve))
    const r = await open(`/results?format=modern&season=${SPRING.id}`, { seasons })
    expect(page().querySelector('[aria-label="Loading results"]')).not.toBeNull()
    expect(r.reports()).toEqual([])
    answer(list())
    await flushPromises()
    expect(text(page().querySelector('.rs-stat'))).toContain('Modern · Spring')
  })

  it('still shows the numbers and Show all seasons when the seasons fail to load', async () => {
    const r = await open(`/results?format=modern&season=${SPRING.id}`, { seasons: down })
    expect(showing()).toBe('Showing Modern · Selected season')
    expect(text(page().querySelector('.rs-stat'))).toContain('Modern · Selected season')
    expect(button('Show all seasons')).toBeDefined()
    expect(r.reports()).toHaveLength(4)
    for (const call of r.reports()) expect(seasonAsked(call)).toBe(SPRING.id)
  })

  it('ignores it without a notice while the flag is off, valid or not', async () => {
    for (const id of [SPRING.id, 'nonsense']) {
      const r = await open(`/results?format=modern&season=${id}`, { on: false })
      expect(r.reports().some(seasonAsked)).toBe(false)
      expect(r.calls).not.toContain('/seasons')
      expect(text(page())).not.toContain('Some filters were removed')
      expect(showing()).toBe('Showing Modern')
      r.wrapper.unmount()
    }
    mounted = null
  })
})

describe('results: a season with no matches (#650)', () => {
  const at = (id: string, more = '') => `/results?format=modern&season=${id}${more}`
  const empty = () => text(page().querySelector('.rs-empty'))

  it.each([
    [SUMMER, '', 'It runs from 1 Jun 2027. Matches you log from that day count here.'],
    [
      SUMMER,
      '&view=team',
      'It runs from 1 Jun 2027. Matches the team logs from that day count here.',
    ],
    [JUNE_JULY, '', 'It runs 1 Jun – 31 Jul 2027. Matches you log on those days count here.'],
    [SPRING, '', 'It runs 1 Mar – 30 Apr 2027. Matches you log on those days count here.'],
    [WINTER, '', 'It ran 4 Jan – 28 Feb 2027. No matches were logged on those days.'],
  ])('says when it runs or ran: %o %s', async (season, more, reason) => {
    const r = await open(at(season.id, more), { played: false, seasons: () => list([season]) })
    expect(empty()).toContain(`No matches in ${season.name}`)
    expect(empty()).toContain(reason)
    await press('Show all seasons', page().querySelector('.rs-empty')!)
    expect(r.query().season).toBeUndefined()
  })

  it('says so when its only matches are games between teammates (#744)', async () => {
    await open(at(WINTER.id, '&view=team'), { played: false, excluded: 2 })
    expect(text(page())).toContain('Leaving out 2 reports')
    expect(text(page().querySelector('.mt-hint__title'))).toBe(
      'Only games between teammates for these filters',
    )
    expect(text(page())).not.toMatch(/No matches (in|were logged)/)
    expect(page().querySelector('[aria-label="Recent matches (team)"]')).not.toBeNull()
  })

  it('blames the filters when there are others', async () => {
    await open(at(SPRING.id, '&opponentArchetype=unknown'), { played: false })
    expect(empty()).toContain('No matches for these filters')
  })
})

describe('results: Season in Filters (#650)', () => {
  it("selects a picked format's running season, and says so", async () => {
    const r = await openFilters('/results')
    expect(select()).toBeNull()
    expect(help()).toBe('All seasons. Pick a format to choose one of its seasons.')
    await press('Modern', sheet()!)
    expect([...select()!.options].map(text)).toEqual([
      'All seasons',
      'Summer · from 1 Jun 2027',
      'Spring · 1 Mar – 30 Apr 2027',
      'Winter · 4 Jan – 28 Feb 2027',
    ])
    expect(chosen()).toContain('Spring')
    expect(help()).toBe("Spring is running, so it's selected.")
    expect(select()!.getAttribute('aria-describedby')).toBe('rs-f-season-help')
    await press('Show results', sheet()!)
    expect(r.query()).toEqual({ format: 'modern', season: SPRING.id })
  })

  it('stays on All seasons in a gap, and in a format with no seasons', async () => {
    const r = await openFilters('/results', { seasons: () => list([WINTER, SUMMER]) })
    await press('Modern', sheet()!)
    expect(chosen()).toBe('All seasons')
    expect(help()).toBe('No Modern season is running today, so every match counts.')
    select()!.selectedIndex = 2
    select()!.dispatchEvent(new Event('change'))
    await flushPromises()
    expect(chosen()).toContain('Winter')
    expect(help()).toBe('')
    await press('Standard', sheet()!)
    expect(select()).toBeNull()
    expect(help()).toBe('Standard has no seasons yet, so every match counts.')
    await press('Show results', sheet()!)
    expect(r.query()).toEqual({ format: 'standard' })
  })

  it('swaps the season with the format, and All drops it', async () => {
    const r = await openFilters(`/results?format=modern&season=${WINTER.id}`)
    expect(chosen()).toContain('Winter')
    expect(help()).toBe('')
    await press('Pioneer', sheet()!)
    expect(chosen()).toContain('RCQ season')
    await press('All', sheet()!)
    await press('Show results', sheet()!)
    expect(r.query()).toEqual({})
  })

  it.each([
    ['has no running season', () => list([WINTER, { ...RCQ, status: 'ended' }]), 'All seasons'],
    ["can't load its seasons", down, ''],
  ])('drops the season when the new format %s', async (_, seasons, choice) => {
    const r = await openFilters(`/results?format=modern&season=${WINTER.id}`, { seasons })
    await press('Pioneer', sheet()!)
    expect(chosen()).toBe(choice)
    await press('Show results', sheet()!)
    expect(r.query()).toEqual({ format: 'pioneer' })
  })

  it('keeps the season in the URL when nothing about it changes, even on the same format', async () => {
    const r = await openFilters(`/results?format=modern&season=${WINTER.id}`)
    await press('Modern', sheet()!)
    await press('Show results', sheet()!)
    expect(r.query()).toEqual({ format: 'modern', season: WINTER.id })
  })

  it('does not select the running season just by opening Filters', async () => {
    const r = await openFilters('/results?format=modern')
    expect(chosen()).toBe('All seasons')
    expect(help()).toBe('')
    await press('Show results', sheet()!)
    expect(r.query()).toEqual({ format: 'modern' })
  })

  it('applies a season chosen from the list, and Clear all filters drops it', async () => {
    const r = await openFilters('/results?format=modern')
    select()!.selectedIndex = 3
    select()!.dispatchEvent(new Event('change'))
    await press('Show results', sheet()!)
    expect(r.query()).toEqual({ format: 'modern', season: WINTER.id })
    await press('Filters')
    await press('Clear all filters', sheet()!)
    expect(r.query()).toEqual({})
  })

  it("lists the season's players, but never asks for a deleted season's", async () => {
    const asked = (calls: string[]) =>
      calls.filter((c) => c.startsWith('/reports/players')).map(seasonAsked)
    const r = await openFilters(`/results?view=team&format=modern&season=${WINTER.id}`)
    expect(asked(r.calls)).toEqual([WINTER.id, WINTER.id])
    r.wrapper.unmount()
    const gone = await openFilters(`/results?view=team&format=modern&season=${GONE}`)
    expect(chosen()).toBe('Deleted season')
    expect(asked(gone.calls)).toEqual([null])
  })

  it('selects the running season once late seasons arrive', async () => {
    let answer: (r: Response) => void = () => {}
    await openFilters('/results', {
      seasons: () => new Promise<Response>((resolve) => (answer = resolve)),
    })
    await press('Modern', sheet()!)
    expect(help()).toBe('Loading seasons…')
    answer(list())
    await flushPromises()
    expect(chosen()).toContain('Spring')
  })

  it('leaves All seasons alone when late seasons arrive and no format was picked', async () => {
    let answer: (r: Response) => void = () => {}
    await openFilters('/results?format=modern', {
      seasons: () => new Promise<Response>((resolve) => (answer = resolve)),
    })
    answer(list())
    await flushPromises()
    expect(chosen()).toBe('All seasons')
  })

  it('applies all seasons, as it says, when a deleted season came without a format', async () => {
    const r = await openFilters(`/results?season=${GONE}`)
    expect(help()).toBe('All seasons. Pick a format to choose one of its seasons.')
    await press('Show results', sheet()!)
    expect(r.query()).toEqual({})
  })

  it('drops a deleted season when its format has none left', async () => {
    const r = await openFilters(`/results?format=standard&season=${GONE}`)
    await press('Show results', sheet()!)
    expect(r.query()).toEqual({ format: 'standard' })
  })

  describe('when the list changes while Filters is open', () => {
    async function pickModern() {
      const lists = [Promise.resolve(list([WINTER]))]
      let refresh: (r: Response) => void = () => {}
      lists.push(new Promise<Response>((resolve) => (refresh = resolve)))
      await openFilters('/results', { seasons: () => lists.shift()! })
      await press('Modern', sheet()!)
      expect(chosen()).toBe('All seasons')
      return async () => {
        refresh(list())
        await flushPromises()
      }
    }

    it('selects a season that is now running', async () => {
      const refresh = await pickModern()
      await refresh()
      expect(chosen()).toContain('Spring')
    })

    it('keeps a season chosen by hand', async () => {
      const refresh = await pickModern()
      select()!.selectedIndex = 1
      select()!.dispatchEvent(new Event('change'))
      await refresh()
      expect(chosen()).toContain('Winter')
    })
  })

  describe('when the seasons could not load', () => {
    let up = false
    const seasons = () => (up ? list() : down())
    const alert = () => sheet()!.querySelector('[role="alert"]')
    beforeEach(() => (up = false))
    async function tryAgain() {
      button('Try again', alert()!)!.focus()
      await press('Try again', alert()!)
    }

    it('says so, and Try again selects the running season and keeps focus there', async () => {
      await openFilters('/results', { seasons })
      expect(alert()).toBeNull()
      await press('Modern', sheet()!)
      expect(text(alert())).toBe("Couldn't load the seasons. Try again")
      expect(help()).toBe('')
      await tryAgain()
      expect(alert()).not.toBeNull()
      up = true
      await tryAgain()
      expect(alert()).toBeNull()
      expect(chosen()).toContain('Spring')
      expect(document.activeElement).toBe(select())
    })

    it('moves focus to the line under Season when the format has none', async () => {
      await openFilters('/results?format=standard', { seasons })
      up = true
      await tryAgain()
      expect(document.activeElement?.id).toBe('rs-f-season-help')
      expect(document.activeElement?.getAttribute('tabindex')).toBe('-1')
      expect(help()).toContain('Standard has no seasons yet')
    })

    it('moves focus only once the seasons load when the click left it on the dialog', async () => {
      await openFilters('/results?format=modern', { seasons })
      const dialog = sheet() as HTMLElement
      dialog.focus()
      await press('Try again', alert()!)
      expect(document.activeElement).toBe(dialog)
      up = true
      await press('Try again', alert()!)
      expect(document.activeElement).toBe(select())
    })

    it('leaves focus where the player moved it during Try again', async () => {
      let answer: (r: Response) => void = () => {}
      const slow = () => new Promise<Response>((resolve) => (answer = resolve))
      await openFilters('/results?format=modern', { seasons: () => (up ? slow() : down()) })
      up = true
      await tryAgain()
      const deck = sheet()!.querySelector<HTMLSelectElement>('#rs-f-deck')!
      deck.focus()
      answer(list())
      await flushPromises()
      expect(document.activeElement).toBe(deck)
    })

    it('keeps a linked season that has no format when another filter changes', async () => {
      const r = await openFilters(`/results?season=${SPRING.id}`, { seasons })
      expect(help()).toBe('')
      expect(alert()).not.toBeNull()
      await press('Show results', sheet()!)
      expect(r.query()).toEqual({ season: SPRING.id })
    })

    it.each([
      [`season=${RCQ.id}`, { format: 'pioneer', season: RCQ.id }, false],
      [`format=modern&season=${RCQ.id}`, { format: 'modern' }, true],
    ])('keeps Filters open when the seasons then correct %s', async (query, corrected, notice) => {
      const r = await openFilters(`/results?${query}`, { seasons })
      up = true
      await tryAgain()
      expect(sheet()).not.toBeNull()
      sheet()!.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click()
      await flushPromises()
      expect(r.query()).toEqual(corrected)
      expect(text(page()).includes('Some filters were removed')).toBe(notice)
      r.wrapper.unmount()

      up = false
      const applied = await openFilters(`/results?${query}`, { seasons })
      up = true
      await tryAgain()
      expect(chosen()).not.toBe('Deleted season')
      await press("Don't know? Mark as Unknown", sheet()!)
      await press('Show results', sheet()!)
      expect(applied.query()).toEqual({ ...corrected, opponentArchetype: 'unknown' })
    })
  })

  it("isn't there while the flag is off", async () => {
    const r = await openFilters('/results', { on: false })
    await press('Modern', sheet()!)
    expect(text(sheet())).not.toMatch(/season/i)
    await press('Show results', sheet()!)
    expect(r.query()).toEqual({ format: 'modern' })
    expect(showing()).toBe('Showing Modern')
    expect(r.calls).not.toContain('/seasons')
  })
})

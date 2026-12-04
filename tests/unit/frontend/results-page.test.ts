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

async function mountAt(path: string, summary: () => Response, attach = false) {
  await readySession()
  const fetch = vi.fn(async (url: string) =>
    url.startsWith('/api/v1/reports/summary') ? summary() : json(200, { decks: [] }),
  )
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
    expect(urls.filter((u) => u.startsWith('/api/v1/reports')).at(-1)).toBe(
      '/api/v1/reports/summary?',
    )
  })

  it('switches view through the URL and drops the player filter for My results', async () => {
    const w = await mountAt('/results?view=team&player=m-sam&format=modern', () =>
      json(200, decisive),
    )
    expect(w.text()).toContain('Showing One player · Modern')
    await w.get('[data-view="my"]').trigger('click')
    await flushPromises()
    expect(w.router.currentRoute.value.query).toEqual({ format: 'modern' })
    expect(w.get('[data-view="my"]').attributes('aria-checked')).toBe('true')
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
    expect(document.activeElement?.getAttribute('data-view')).toBe('my')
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
})

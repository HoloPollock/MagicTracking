// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createWebHistory } from 'vue-router'
import type { ListedMatch } from '../../../shared/contracts/matches'
import App from '../../../src/App.vue'
import { createAppRouter } from '../../../src/router'
import { bootstrapFixture, readySession } from './session-fixture'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const apiError = (status: number, code: string) =>
  json(status, { error: { code, message: 'Not allowed.', requestId: 'r' } })

const match = (over: Partial<ListedMatch> = {}): ListedMatch => ({
  id: 'x1',
  reporter: { membershipId: bootstrapFixture.viewer.membershipId, displayName: 'Sam' },
  deck: { id: 'd1', name: 'Rakdos Midrange' },
  format: 'pioneer',
  ownArchetype: { id: 'a1', displayName: 'Rakdos Midrange' },
  opponent: { kind: 'known', archetype: { id: 'a2', displayName: 'Izzet Phoenix' } },
  mode: 'games',
  games: ['W', 'L', 'W'],
  outcome: 'W',
  note: 'Boarded in 2 Duress.',
  loggedAt: '2026-12-02T20:10:00.000Z',
  updatedAt: '2026-12-02T20:10:00.000Z',
  version: 1,
  isOwn: true,
  ...over,
})
const teammate = (over: Partial<ListedMatch> = {}) =>
  match({ reporter: { membershipId: 'm-alex', displayName: 'Alex Rivera' }, isOwn: false, ...over })

type Answer = (method: string, url: string) => Response | undefined

async function mountAt(path: string, answer: Answer, admin = false, web = false, back?: string) {
  await readySession(
    admin
      ? {
          viewer: { ...bootstrapFixture.viewer, role: 'admin' },
          capabilities: { canInvite: true, canManageMembers: true, canManageArchetypes: true },
        }
      : {},
  )
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const res = answer(method, url)
    if (res) return res
    if (url.startsWith('/api/v1/matches?')) return json(200, { items: [], nextCursor: null })
    if (url.startsWith('/api/v1/reports/summary'))
      return json(200, {
        wins: 0,
        losses: 0,
        draws: 0,
        total: 0,
        decisive: 0,
        winRate: null,
        ciLower: null,
        ciUpper: null,
      })
    if (url.startsWith('/api/v1/reports/matchups'))
      return json(200, { groupBy: new URL(url, 'http://x').searchParams.get('groupBy'), rows: [] })
    if (url.startsWith('/api/v1/reports/players')) return json(200, { rows: [] })
    return json(200, { decks: [] })
  })
  vi.stubGlobal('fetch', fetch)
  // Memory history keeps no `back` state; the browser history does.
  const router = createAppRouter(web ? createWebHistory() : createMemoryHistory())
  await router.push(path)
  // Pretend the user arrived from `back` (web history only).
  if (back) router.options.history.replace(path, { back })
  await router.isReady()
  const wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body })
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
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

const byText = (text: string, root: ParentNode = document) =>
  [...root.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent?.trim() === text,
  )
const dialog = () => document.querySelector('[role="alertdialog"]')!

describe('match details', () => {
  it('shows your match as a description list with Delete, and Results as the current nav item', async () => {
    const w = await mountAt('/matches/x1', (m, u) =>
      u === '/api/v1/matches/x1' ? json(200, match()) : undefined,
    )
    expect(w.fetch.mock.calls.some(([u]) => u === '/api/v1/matches/x1')).toBe(true)
    expect(w.get('h1').text()).toBe('Match details')
    expect(w.get('.mt-score').text()).toContain('2–1')
    const pairs = w.findAll('.mx-dl dt').map((dt) => dt.text())
    expect(pairs).toEqual([
      'Logged by',
      'Deck',
      'Own archetype',
      'Opponent',
      'Games',
      'Note',
      'Logged',
    ])
    expect(w.get('.mx-dl').text()).toContain('You')
    expect(w.findAll('.mt-game .mt-sr-only').map((s) => s.text())).toEqual([
      'Game 1: Win',
      'Game 2: Loss',
      'Game 3: Win',
    ])
    expect(w.get('time').attributes('datetime')).toBe('2026-12-02T20:10:00.000Z')
    expect(w.text()).not.toContain('Edited')
    expect(byText('Delete match')).toBeDefined()
    expect(w.text()).not.toContain('read-only')
    const current = w.findAll('[aria-current="page"]').map((a) => a.text())
    expect(current.length).toBeGreaterThan(0)
    expect(current.every((t) => t === 'Results')).toBe(true)
  })

  it.each([
    ['a teammate', false],
    ['an admin', true],
  ])('hides Delete for %s viewing someone else’s match', async (_who, admin) => {
    const w = await mountAt(
      '/matches/x1',
      (m, u) => (u === '/api/v1/matches/x1' ? json(200, teammate()) : undefined),
      admin,
    )
    expect(byText('Delete match')).toBeUndefined()
    expect(w.text()).not.toContain('Edit match')
    expect(w.get('.mt-alert--info').text()).toContain('Logged by Alex Rivera (read-only)')
    expect(w.get('.mt-alert--info').text()).toContain('Only Alex Rivera can edit or delete')
    expect(w.get('.mx-dl').text()).toContain('Alex Rivera')
  })

  it('shows a match-only result, an Unknown opponent, no note, and when it was edited', async () => {
    const w = await mountAt('/matches/x1', (m, u) =>
      u === '/api/v1/matches/x1'
        ? json(
            200,
            match({
              mode: 'match_only',
              games: [],
              outcome: 'D',
              opponent: { kind: 'unknown' },
              note: null,
              version: 2,
              updatedAt: '2026-12-02T20:31:00.000Z',
            }),
          )
        : undefined,
    )
    const dl = w.get('.mx-dl')
    expect(dl.findAll('dt').map((d) => d.text())).toContain('Result')
    expect(dl.text()).toContain('D · Draw')
    expect(dl.text()).toContain('D · Draw (match only, no game results)')
    expect(dl.text()).toContain('Unknown archetype')
    expect(dl.text()).toContain('No note')
    expect(dl.text()).toContain('· Edited')
    expect(dl.findAll('time').map((t) => t.attributes('datetime'))).toEqual([
      '2026-12-02T20:10:00.000Z',
      '2026-12-02T20:31:00.000Z',
    ])
  })

  it('shows Not found for a 404, with a way back to results', async () => {
    const w = await mountAt('/matches/x9', (m, u) =>
      u === '/api/v1/matches/x9' ? apiError(404, 'not_found') : undefined,
    )
    expect(w.get('h1').text()).toBe('Match not found')
    expect(w.text()).toContain("It may have been deleted, or it isn't one of your team's matches.")
    expect(w.get('.mx-back').attributes('href')).toBe('/results')
    expect(w.get('.mx-page a.mt-button--primary').text()).toBe('Go to results')
  })

  it('offers Try again when loading fails, then shows the match', async () => {
    let calls = 0
    const w = await mountAt('/matches/x1', (m, u) =>
      u === '/api/v1/matches/x1'
        ? calls++
          ? json(200, match())
          : new Response('<html>', { status: 502 })
        : undefined,
    )
    expect(w.get('[role="alert"]').text()).toContain("Couldn't load this match")
    await byText('Try again')!.click()
    await flushPromises()
    expect(w.get('h1').text()).toBe('Match details')
    expect(w.find('.mx-dl').exists()).toBe(true)
  })
})

describe('match details: delete', () => {
  it('confirms with Cancel focused, then returns to results with “Match deleted”', async () => {
    const w = await mountAt('/matches/x1', (m, u) => {
      if (u !== '/api/v1/matches/x1') return undefined
      return m === 'DELETE' ? new Response(null, { status: 204 }) : json(200, match())
    })
    await byText('Delete match')!.click()
    await flushPromises()
    expect(dialog().hasAttribute('open')).toBe(true)
    expect(dialog().textContent).toContain('Win 2–1 vs Izzet Phoenix, logged')
    expect(document.activeElement?.textContent?.trim()).toBe('Cancel')

    byText('Cancel', dialog())!.click()
    await flushPromises()
    expect(dialog().hasAttribute('open')).toBe(false)
    expect(document.activeElement?.textContent?.trim()).toBe('Delete match')

    await byText('Delete match')!.click()
    await flushPromises()
    byText('Delete match', dialog())!.click()
    await flushPromises()
    expect(w.fetch.mock.calls.some(([, i]) => i?.method === 'DELETE')).toBe(true)
    // Results is a lazy route: wait for it to load and render.
    await vi.waitFor(() => expect(w.find('.mt-alert--success').exists()).toBe(true))
    expect(w.router.currentRoute.value.path).toBe('/results')
    expect(document.activeElement?.id).toBe('main')
    expect(w.get('.mt-alert--success').text()).toContain('Match deleted')
    expect(w.get('.mt-alert--success').text()).toContain(
      'Win 2–1 vs Izzet Phoenix was removed from your results.',
    )
    // Results mounted afresh, so its recent matches were fetched after the delete.
    const calls = w.fetch.mock.calls.map(([u, i]) => `${i?.method ?? 'GET'} ${u}`)
    const del = calls.findIndex((c) => c.startsWith('DELETE'))
    expect(calls.slice(del).some((c) => c.startsWith('GET /api/v1/matches?'))).toBe(true)

    // The notice shows once: Results opened again later doesn't repeat it.
    await w.router.push('/decks')
    await w.router.push('/results')
    await vi.waitFor(() => expect(w.find('h1').text()).toBe('Results'))
    expect(w.find('.mt-alert--success').exists()).toBe(false)
  })

  it('shows Not found when the match was already deleted somewhere else', async () => {
    let deleted = false
    const w = await mountAt('/matches/x1', (m, u) => {
      if (u !== '/api/v1/matches/x1') return undefined
      return m === 'DELETE' || deleted ? apiError(404, 'not_found') : json(200, match())
    })
    await byText('Delete match')!.click()
    deleted = true
    byText('Delete match', dialog())!.click()
    await flushPromises()
    expect(w.get('h1').text()).toBe('Match not found')
  })

  it('returns to the results page the user came from, filters included', async () => {
    const w = await mountAt(
      '/results?view=team',
      (m, u) => {
        if (u !== '/api/v1/matches/x1') return undefined
        return m === 'DELETE' ? new Response(null, { status: 204 }) : json(200, match())
      },
      false,
      true,
    )
    await w.router.push('/matches/x1')
    await flushPromises()
    expect(w.find('.mx-back').attributes('href')).toBe('/results?view=team')
    await byText('Delete match')!.click()
    byText('Delete match', dialog())!.click()
    await vi.waitFor(() => expect(w.find('.mt-alert--success').exists()).toBe(true))
    expect(w.router.currentRoute.value.fullPath).toBe('/results?view=team')
  })

  it('keeps the dialog open with an error when the delete fails', async () => {
    const w = await mountAt('/matches/x1', (m, u) => {
      if (u !== '/api/v1/matches/x1') return undefined
      return m === 'DELETE' ? apiError(403, 'forbidden') : json(200, match())
    })
    await byText('Delete match')!.click()
    byText('Delete match', dialog())!.click()
    await flushPromises()
    expect(dialog().hasAttribute('open')).toBe(true)
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain(
      "Couldn't delete the match",
    )
    expect(w.router.currentRoute.value.path).toBe('/matches/x1')
  })

  it.each(['/resultsfoo', '//evil.example'])(
    'ignores a “came from” of %s and goes back to plain /results',
    async (from) => {
      const w = await mountAt(
        '/matches/x1',
        (m, u) => {
          if (u !== '/api/v1/matches/x1') return undefined
          return m === 'DELETE' ? new Response(null, { status: 204 }) : json(200, match())
        },
        false,
        true,
        from,
      )
      expect(w.router.options.history.state.back).toBe(from)
      expect(w.get('.mx-back').attributes('href')).toBe('/results')
      await byText('Delete match')!.click()
      byText('Delete match', dialog())!.click()
      await vi.waitFor(() => expect(w.find('.mt-alert--success').exists()).toBe(true))
      expect(w.router.currentRoute.value.fullPath).toBe('/results')
    },
  )

  /** A match whose DELETE waits until `finish()` is called. */
  async function mountPendingDelete() {
    let finish = () => {}
    const pending = new Promise<Response>((resolve) => {
      finish = () => resolve(new Response(null, { status: 204 }))
    })
    const w = await mountAt('/matches/x1', (m, u) => {
      if (u !== '/api/v1/matches/x1') return undefined
      return m === 'DELETE' ? (pending as unknown as Response) : json(200, match())
    })
    const deletes = () => w.fetch.mock.calls.filter(([, i]) => i?.method === 'DELETE').length
    return Object.assign(w, { finish, deletes })
  }

  it('sends one DELETE when confirm is pressed twice, then shows “Match deleted”', async () => {
    const w = await mountPendingDelete()
    await byText('Delete match')!.click()
    await flushPromises()
    byText('Delete match', dialog())!.click()
    await flushPromises()
    expect(dialog().textContent).toContain('Deleting…')
    byText('Deleting…', dialog())!.click()
    await flushPromises()
    w.finish()
    await vi.waitFor(() => expect(w.find('.mt-alert--success').exists()).toBe(true))
    expect(w.deletes()).toBe(1)
    expect(w.router.currentRoute.value.path).toBe('/results')
    expect(w.get('.mt-alert--success').text()).toContain('Match deleted')
  })

  it('keeps the dialog open on Esc or Cancel while the delete is pending', async () => {
    const w = await mountPendingDelete()
    await byText('Delete match')!.click()
    await flushPromises()
    byText('Delete match', dialog())!.click()
    await flushPromises()
    dialog().dispatchEvent(new Event('cancel', { cancelable: true }))
    await flushPromises()
    expect(dialog().hasAttribute('open')).toBe(true)
    byText('Cancel', dialog())!.click()
    await flushPromises()
    expect(dialog().hasAttribute('open')).toBe(true)
    w.finish()
    await vi.waitFor(() => expect(w.find('.mt-alert--success').exists()).toBe(true))
  })
})

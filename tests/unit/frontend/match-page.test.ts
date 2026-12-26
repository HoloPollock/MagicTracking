// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createWebHistory } from 'vue-router'
import type { ListedMatch } from '../../../shared/contracts/matches'
import type { MatchupGroup } from '../../../shared/contracts/reports'
import App from '../../../src/App.vue'
import { readLastDetails } from '../../../src/composables/useLastDetails'
import { createAppRouter } from '../../../src/router'
import { readySession, TEAM_API, teamRoute } from './session-fixture'
import { buildBootstrap, type FlagOverrides } from '../../builders/bootstrap'
import { buildListedMatch, buildMatchList } from '../../builders/matches'
import { buildMatchups, buildPlayers, buildSummary } from '../../builders/reports'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const apiError = (status: number, code: string) =>
  json(status, { error: { code, message: 'Not allowed.', requestId: 'r' } })

const match = (over: Partial<ListedMatch> = {}) =>
  buildListedMatch({
    opponent: { kind: 'known', archetype: { id: 'a2', displayName: 'Izzet Phoenix' } },
    note: 'Boarded in 2 Duress.',
    ...over,
  })
const teammate = (over: Partial<ListedMatch> = {}) =>
  match({ reporter: { membershipId: 'm-alex', displayName: 'Alex Rivera' }, isOwn: false, ...over })

type Answer = (method: string, url: string) => Response | undefined

async function mountAt(
  path: string,
  answer: Answer,
  admin = false,
  web = false,
  back?: string,
  flags: FlagOverrides = {},
) {
  await readySession({ ...(admin && { viewer: { role: 'admin' } }), flags })
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const res = answer(method, url)
    if (res) return res
    if (url.startsWith(`${TEAM_API}/matches?`)) return json(200, buildMatchList())
    if (url.startsWith(`${TEAM_API}/reports/summary`)) return json(200, buildSummary())
    if (url.startsWith(`${TEAM_API}/reports/matchups`)) {
      const groupBy = new URL(url, 'http://x').searchParams.get('groupBy') as MatchupGroup
      return json(200, buildMatchups({ groupBy }))
    }
    if (url.startsWith(`${TEAM_API}/reports/players`)) {
      return json(200, buildPlayers())
    }
    return json(200, { decks: [] })
  })
  vi.stubGlobal('fetch', fetch)
  // Memory history keeps no `back` state; the browser history does.
  const router = createAppRouter(web ? createWebHistory() : createMemoryHistory())
  await router.push(teamRoute(path))
  // Pretend the user arrived from `back` (web history only).
  if (back) router.options.history.replace(path, { back })
  await router.isReady()
  const wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body })
  await flushPromises()
  return Object.assign(wrapper, { router, fetch })
}

/** Answers every edit with `patch`, and returns the bodies sent. */
function answerPatch(
  { fetch }: Awaited<ReturnType<typeof mountAt>>,
  patch: (body: unknown) => Response | Promise<Response>,
) {
  const bodies: Record<string, unknown>[] = []
  const base = fetch.getMockImplementation()!
  fetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method !== 'PATCH') return base(url, init)
    bodies.push(JSON.parse(String(init.body)))
    return patch(bodies.at(-1))
  })
  return bodies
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
      u === `${TEAM_API}/matches/x1` ? json(200, match()) : undefined,
    )
    expect(w.fetch.mock.calls.some(([u]) => u === `${TEAM_API}/matches/x1`)).toBe(true)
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
      (m, u) => (u === `${TEAM_API}/matches/x1` ? json(200, teammate()) : undefined),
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
      u === `${TEAM_API}/matches/x1`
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
      u === `${TEAM_API}/matches/x9` ? apiError(404, 'not_found') : undefined,
    )
    expect(w.get('h1').text()).toBe('Match not found')
    expect(w.text()).toContain("It may have been deleted, or it isn't one of your team's matches.")
    expect(w.get('.mx-back').attributes('href')).toBe(teamRoute('/results'))
    expect(w.get('.mx-page a.mt-button--primary').text()).toBe('Go to results')
  })

  it('offers Try again when loading fails, then shows the match', async () => {
    let calls = 0
    const w = await mountAt('/matches/x1', (m, u) =>
      u === `${TEAM_API}/matches/x1`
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
      if (u !== `${TEAM_API}/matches/x1`) return undefined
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
    expect(w.router.currentRoute.value.path).toBe(teamRoute('/results'))
    expect(document.activeElement?.id).toBe('main')
    expect(w.get('.mt-alert--success').text()).toContain('Match deleted')
    expect(w.get('.mt-alert--success').text()).toContain(
      'Win 2–1 vs Izzet Phoenix was removed from your results.',
    )
    // Results mounted afresh, so its recent matches were fetched after the delete.
    const calls = w.fetch.mock.calls.map(([u, i]) => `${i?.method ?? 'GET'} ${u}`)
    const del = calls.findIndex((c) => c.startsWith('DELETE'))
    expect(calls.slice(del).some((c) => c.startsWith(`GET ${TEAM_API}/matches?`))).toBe(true)

    // The notice shows once: Results opened again later doesn't repeat it.
    await w.router.push(teamRoute('/decks'))
    await w.router.push(teamRoute('/results'))
    await vi.waitFor(() => expect(w.find('h1').text()).toBe('Results'))
    expect(w.find('.mt-alert--success').exists()).toBe(false)
  })

  it('shows Not found when the match was already deleted somewhere else', async () => {
    let deleted = false
    const w = await mountAt('/matches/x1', (m, u) => {
      if (u !== `${TEAM_API}/matches/x1`) return undefined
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
        if (u !== `${TEAM_API}/matches/x1`) return undefined
        return m === 'DELETE' ? new Response(null, { status: 204 }) : json(200, match())
      },
      false,
      true,
    )
    await w.router.push(teamRoute('/matches/x1'))
    await flushPromises()
    expect(w.find('.mx-back').attributes('href')).toBe(teamRoute('/results?view=team'))
    await byText('Delete match')!.click()
    byText('Delete match', dialog())!.click()
    await vi.waitFor(() => expect(w.find('.mt-alert--success').exists()).toBe(true))
    expect(w.router.currentRoute.value.fullPath).toBe(teamRoute('/results?view=team'))
  })

  it('keeps the dialog open with an error when the delete fails', async () => {
    const w = await mountAt('/matches/x1', (m, u) => {
      if (u !== `${TEAM_API}/matches/x1`) return undefined
      return m === 'DELETE' ? apiError(403, 'forbidden') : json(200, match())
    })
    await byText('Delete match')!.click()
    byText('Delete match', dialog())!.click()
    await flushPromises()
    expect(dialog().hasAttribute('open')).toBe(true)
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain(
      "Couldn't delete the match",
    )
    expect(w.router.currentRoute.value.path).toBe(teamRoute('/matches/x1'))
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain('Not allowed.')
  })

  it('never shows the server’s text for a 500', async () => {
    await mountAt('/matches/x1', (m, u) => {
      if (u !== `${TEAM_API}/matches/x1`) return undefined
      return m === 'DELETE'
        ? json(500, { error: { code: 'internal', message: 'boom', requestId: 'r' } })
        : json(200, match())
    })
    await byText('Delete match')!.click()
    byText('Delete match', dialog())!.click()
    await flushPromises()
    const alert = dialog().querySelector('[role="alert"]')?.textContent
    expect(alert).toContain('Something went wrong on our side. Try again in a moment.')
    expect(alert).not.toContain('boom')
  })

  it.each(['/resultsfoo', '//evil.example'])(
    'ignores a “came from” of %s and goes back to plain /results',
    async (from) => {
      const w = await mountAt(
        '/matches/x1',
        (m, u) => {
          if (u !== `${TEAM_API}/matches/x1`) return undefined
          return m === 'DELETE' ? new Response(null, { status: 204 }) : json(200, match())
        },
        false,
        true,
        from,
      )
      expect(w.router.options.history.state.back).toBe(from)
      expect(w.get('.mx-back').attributes('href')).toBe(teamRoute('/results'))
      await byText('Delete match')!.click()
      byText('Delete match', dialog())!.click()
      await vi.waitFor(() => expect(w.find('.mt-alert--success').exists()).toBe(true))
      expect(w.router.currentRoute.value.fullPath).toBe(teamRoute('/results'))
    },
  )

  /** A match whose DELETE waits until `finish()` is called. */
  async function mountPendingDelete(answer = () => new Response(null, { status: 204 })) {
    let finish = () => {}
    const pending = new Promise<Response>((resolve) => {
      finish = () => resolve(answer())
    })
    const w = await mountAt('/matches/x1', (m, u) => {
      if (u !== `${TEAM_API}/matches/x1`) return undefined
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
    expect(w.router.currentRoute.value.path).toBe(teamRoute('/results'))
    expect(w.get('.mt-alert--success').text()).toContain('Match deleted')
  })

  it('leaves focus alone when a 404 arrives after Back left the page', async () => {
    const w = await mountPendingDelete(() => apiError(404, 'not_found'))
    byText('Delete match')!.click()
    await flushPromises()
    byText('Delete match', dialog())!.click()
    await w.router.push(teamRoute('/decks'))
    await vi.waitFor(() => expect(w.find('h1').text()).toBe('Decks'))
    const link = w.get<HTMLElement>('.sidebar__link').element
    link.focus()
    w.finish()
    await flushPromises()
    expect(document.activeElement).toBe(link)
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

describe('match details: edit', () => {
  const catalog = {
    archetypes: [
      { id: 'a2', format: 'pioneer', displayName: 'Izzet Phoenix', canonicalId: 'a2' },
      { id: 'a3', format: 'pioneer', displayName: 'Azorius Control', canonicalId: 'a3' },
    ],
  }
  /** Answers GET with `loaded()` (so a reload can see a newer record) and PATCH with `patch`. */
  async function mountEdit(
    patch: (body: unknown) => Response | Promise<Response>,
    loaded: () => ListedMatch = () => match(),
    list: () => Response = () => json(200, catalog),
  ) {
    const w = await mountAt('/matches/x1', (m, u) => {
      if (u.startsWith(`${TEAM_API}/archetypes?`)) return list()
      if (u !== `${TEAM_API}/matches/x1`) return undefined
      if (m === 'GET') return json(200, loaded())
      return undefined
    })
    const bodies = answerPatch(w, patch)
    byText('Edit match')!.click()
    await flushPromises()
    return Object.assign(w, { bodies })
  }
  const fields = () => document.querySelector('.mt-logger__fields')!
  const typeNote = async (text: string) => {
    const note = document.querySelector('textarea')!
    note.value = text
    note.dispatchEvent(new Event('input'))
    await flushPromises()
  }
  const confirm = (answer: boolean) => {
    const spy = vi.fn(() => answer)
    vi.stubGlobal('confirm', spy)
    return spy
  }

  it('opens prefilled from a games record, with the deck locked and focus on the heading', async () => {
    const w = await mountEdit(() => json(200, match()))
    const heading = w.get('h1')
    expect(heading.text()).toBe('Edit match')
    expect(document.activeElement).toBe(heading.element)
    expect(w.get('.mt-selection--unknown').text()).toContain('Rakdos Midrange')
    expect(w.text()).toContain('delete this match and log it again')
    expect(w.text()).toMatch(/Logged .+\. The logged time never changes\./)
    expect(w.findAll('.mt-selection__text').map((s) => s.text())).toContain('Izzet Phoenix')
    expect(w.findAll('.mt-sequence .mt-game .mt-sr-only').map((s) => s.text())).toEqual([
      'Game 1: Win',
      'Game 2: Loss',
      'Game 3: Win',
    ])
    expect(w.get('[aria-controls="note-panel"]').attributes('aria-expanded')).toBe('true')
    expect((w.get('textarea').element as HTMLTextAreaElement).value).toBe('Boarded in 2 Duress.')
    expect(w.find('a.mx-back').exists()).toBe(false)
    expect(w.get('textarea').attributes('aria-describedby')).toBe('note-help')
    expect(w.get('#note-help').text()).toContain(
      "Don't include opponents' names or personal details.",
    )
  })

  it('says the archetype list failed only while no opponent is chosen (#592)', async () => {
    const LOAD_FAILED = "Couldn't load the archetypes"
    const w = await mountEdit(
      () => json(200, match()),
      () => match(),
      () => json(500, {}),
    )
    expect(w.text()).not.toContain(LOAD_FAILED)
    await w.get('[aria-label="Clear opponent"]').trigger('click')
    expect(w.text()).toContain(LOAD_FAILED)
    byText('Save changes')!.click() // also in place of "choose the opponent"
    await flushPromises()
    expect(w.get('[role="alert"]').text()).toContain("Choose the opponent's archetype")
    expect(w.get('#opp-error').text()).toContain(LOAD_FAILED)
    byText("Don't know? Mark as Unknown")!.click()
    await flushPromises()
    expect(w.text()).not.toContain(LOAD_FAILED)
  })

  it.each([
    ['failed', () => json(500, {}), false],
    ['loaded', () => json(200, catalog), true],
  ])('says nothing matches only if the list loaded: %s (#599)', async (_, list, shown) => {
    const w = await mountEdit(
      () => json(200, match()),
      () => match(),
      list,
    )
    await w.get('[aria-label="Clear opponent"]').trigger('click')
    await w.get('#opp-input').setValue('Zzz')
    expect(w.text().includes('No Pioneer archetype matches “Zzz”.')).toBe(shown)
  })

  it('saves the ID of an archetype created while editing', async () => {
    const rhinos = { id: 'a9', format: 'pioneer', displayName: 'Rhinos', canonicalId: 'a9' }
    const w = await mountEdit(() => json(200, match({ version: 2 })))
    const base = w.fetch.getMockImplementation()!
    w.fetch.mockImplementation(async (url, init) =>
      init?.method === 'POST' && url === `${TEAM_API}/archetypes`
        ? json(201, { archetype: rhinos, created: true })
        : base(url, init),
    )
    await w.get('[aria-label="Clear opponent"]').trigger('click')
    const input = w.get('#opp-input')
    await input.setValue('Rhinos')
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(w.findAll('.mt-selection__text').map((s) => s.text())).toContain('Rhinos')
    byText('Save changes')!.click()
    await flushPromises()
    expect(w.bodies).toEqual([
      expect.objectContaining({ opponent: { kind: 'known', archetypeId: 'a9' } }),
    ])
  })

  it('empties the search box when a created archetype is cleared (#606)', async () => {
    const rhinos = { id: 'a9', format: 'pioneer', displayName: 'Rhinos', canonicalId: 'a9' }
    const w = await mountEdit(() => json(200, match()))
    const base = w.fetch.getMockImplementation()!
    w.fetch.mockImplementation(async (url, init) =>
      init?.method === 'POST' && url === `${TEAM_API}/archetypes`
        ? json(201, { archetype: rhinos, created: true })
        : base(url, init),
    )
    const clear = () => w.get('[aria-label="Clear opponent"]').trigger('click')
    await clear()
    await w.get('#opp-input').setValue('Rhinos')
    await w.get('#opp-input').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    await clear()
    expect(w.get<HTMLInputElement>('#opp-input').element.value).toBe('')
  })

  it('opens a match-only record with Unknown opponent and no note, and Cancel leaves directly', async () => {
    const ask = confirm(false)
    const w = await mountEdit(
      () => json(200, match()),
      () =>
        match({
          mode: 'match_only',
          games: [],
          outcome: 'D',
          opponent: { kind: 'unknown' },
          note: null,
        }),
    )
    expect(w.get('[data-mode="match_only"]').attributes('aria-checked')).toBe('true')
    expect(w.get('[data-outcome="D"]').attributes('aria-checked')).toBe('true')
    expect(w.get('.mt-selection__text:not(:has(.mt-badge))').text()).toBe('Unknown archetype')
    expect(w.get('[aria-controls="note-panel"]').attributes('aria-expanded')).toBe('false')
    byText('Cancel')!.click()
    await flushPromises()
    expect(ask).not.toHaveBeenCalled()
    expect(w.get('h1').text()).toBe('Match details')
    expect(document.activeElement).toBe(byText('Edit match'))
  })

  it('sends the version and shows “Saving…” with inert fields, then the refreshed details', async () => {
    let finish!: () => void
    const saved = match({ games: ['W', 'W'], version: 2, updatedAt: '2026-12-03T00:52:00.000Z' })
    const w = await mountEdit(
      () => new Promise<Response>((resolve) => (finish = () => resolve(json(200, saved)))),
    )
    byText('Undo game 3')!.click()
    await flushPromises()
    byText('Undo game 2')!.click()
    await flushPromises()
    byText('Win')!.click()
    await flushPromises()
    byText('Save changes')!.click()
    await flushPromises()
    expect(w.bodies).toEqual([
      {
        opponent: { kind: 'known', archetypeId: 'a2' },
        result: { mode: 'games', games: ['W', 'W'], drawConfirmed: false },
        note: 'Boarded in 2 Duress.',
        version: 1,
      },
    ])
    expect(byText('Saving…')!.getAttribute('aria-disabled')).toBe('true')
    expect(fields().hasAttribute('inert')).toBe(true)
    expect(byText('Cancel')!.getAttribute('aria-disabled')).toBe('true')
    byText('Cancel')!.click() // ignored while saving
    await flushPromises()
    expect(w.get('h1').text()).toBe('Edit match')
    finish()
    await flushPromises()
    expect(w.get('h1').text()).toBe('Match details')
    expect(w.get('[role="status"]').text()).toContain('Changes saved')
    expect(w.get('.mt-score').text()).toContain('2–0')
    expect(w.get('.mx-dl').text()).toContain('Edited')
    expect(document.activeElement).toBe(byText('Edit match'))
  })

  it('keeps the edits and offers “Try again” when the save fails, without checking the match or features', async () => {
    const w = await mountEdit(() =>
      json(500, { error: { code: 'internal', message: 'x', requestId: 'r' } }),
    )
    await typeNote('Edited note')
    byText('Save changes')!.click()
    await flushPromises()
    expect(w.get('[role="alert"]').text()).toContain("Couldn't save your changes")
    expect(byText('Try again')).toBeDefined()
    expect((w.get('textarea').element as HTMLTextAreaElement).value).toBe('Edited note')
    expect(fields().hasAttribute('inert')).toBe(false)
    expect(w.fetch.mock.lastCall?.[1]?.method).toBe('PATCH')
  })

  it('locks the form on a stale version and reloads the latest record on request', async () => {
    let latest = match()
    const w = await mountEdit(
      () => apiError(409, 'stale_edit'),
      () => latest,
    )
    await typeNote('Edited note')
    byText('Save changes')!.click()
    await flushPromises()
    expect(w.get('[role="alert"]').text()).toContain('This match changed somewhere else')
    expect(fields().hasAttribute('inert')).toBe(true)
    expect(byText('Save changes')).toBeUndefined()
    expect(byText('Try again')).toBeUndefined()
    expect(document.activeElement).toBe(byText('Reload latest version'))
    latest = match({ games: ['L', 'L'], outcome: 'L', version: 3 })
    const ask = confirm(false)
    byText('Reload latest version')!.click()
    await flushPromises()
    expect(ask).not.toHaveBeenCalled()
    expect(w.bodies).toHaveLength(1)
    expect(w.get('h1').text()).toBe('Match details')
    expect(w.get('.mt-score').text()).toContain('0–2')
  })

  it('shows Not found when the match was deleted elsewhere before the save', async () => {
    let gone = false
    const w = await mountEdit(
      () => {
        gone = true
        return apiError(404, 'not_found')
      },
      () => match(),
    )
    const base = w.fetch.getMockImplementation()!
    w.fetch.mockImplementation(async (url: string, init?: RequestInit) =>
      gone && url === `${TEAM_API}/matches/x1` && (init?.method ?? 'GET') === 'GET'
        ? apiError(404, 'not_found')
        : base(url, init),
    )
    await typeNote('Edited note')
    byText('Save changes')!.click()
    await flushPromises()
    expect(w.get('h1').text()).toBe('Match not found')
  })

  it('closes without a request when nothing changed, and guards unloading only unsaved edits', async () => {
    const w = await mountEdit(() => json(200, match()))
    const unload = () => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(unload()).toBe(false)
    await typeNote('Edited note')
    expect(unload()).toBe(true)
    await typeNote('Boarded in 2 Duress.')
    byText('Save changes')!.click()
    await flushPromises()
    expect(w.bodies).toHaveLength(0)
    expect(w.get('h1').text()).toBe('Match details')
    expect(unload()).toBe(false)
  })

  it('asks “Discard your changes?” before Cancel or navigation drops unsaved edits', async () => {
    const w = await mountEdit(() => json(200, match()))
    byText('Undo game 3')!.click()
    await flushPromises()
    const ask = confirm(false)
    byText('Cancel')!.click()
    await flushPromises()
    expect(ask).toHaveBeenCalledWith('Discard your changes?')
    expect(w.get('h1').text()).toBe('Edit match')
    await w.router.push(teamRoute('/results'))
    await flushPromises()
    expect(w.router.currentRoute.value.path).toBe(teamRoute('/matches/x1'))
    confirm(true)
    byText('Cancel')!.click()
    await flushPromises()
    expect(w.get('h1').text()).toBe('Match details')
    expect(w.findAll('.mt-sequence .mt-game')).toHaveLength(3) // the saved record, unchanged
  })

  it('asks for the draw confirmation on Save for a tied sequence, without sending', async () => {
    const w = await mountEdit(() => json(200, match()))
    byText('Undo game 3')!.click()
    await flushPromises()
    byText('Save changes')!.click()
    await flushPromises()
    expect(w.bodies).toHaveLength(0)
    expect(w.get('[role="alert"]').text()).toContain('Confirm the draw, or add the missing game.')
    expect(w.find('.mt-check input').exists()).toBe(true)
    expect(document.activeElement).toBe(w.get('.mt-check input').element)
  })

  it('shows server field errors on the matching control', async () => {
    // A drawn 1–1 sequence, saved with the draw confirmed, so the tie prompt is showing.
    const drawn = () => match({ games: ['W', 'L', 'D'], outcome: 'D' })
    const w = await mountEdit(
      () =>
        json(422, {
          error: {
            code: 'invalid_result',
            message: 'Check the match result.',
            requestId: 'r',
            fieldErrors: {
              'opponent.archetypeId': [
                { code: 'invalid', message: 'Choose an opponent archetype.' },
              ],
              drawConfirmed: [
                {
                  code: 'draw_confirmation_required',
                  message: 'Game wins are tied. Confirm the match ended in a draw.',
                },
              ],
            },
          },
        }),
      drawn,
    )
    await typeNote('Edited note')
    byText('Save changes')!.click()
    await flushPromises()
    const errors = w.findAll('.mt-error').map((e) => e.text())
    expect(errors).toContain('Choose an opponent archetype.')
    expect(errors).toContain('Game wins are tied. Confirm the match ended in a draw.')
    expect(w.get('.mt-alert--danger .mt-alert__title').text()).toBe("Can't save yet")
    // Focus goes to the first invalid control: Clear, since an opponent is chosen.
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Clear opponent')
  })
})

describe('match details: the Edit link in Recent matches (?edit=1, #736)', () => {
  const open = async (loaded: () => Response, patch = () => json(200, match({ version: 2 }))) => {
    const w = await mountAt('/matches/x1?edit=1', (_method, url) => {
      if (url.startsWith(`${TEAM_API}/archetypes?`)) return json(200, { archetypes: [] })
      return url === `${TEAM_API}/matches/x1` ? loaded() : undefined
    })
    answerPatch(w, patch)
    return w
  }
  const address = (w: Awaited<ReturnType<typeof open>>) => w.router.currentRoute.value.fullPath
  const DETAILS = teamRoute('/matches/x1')

  it('opens the form on your own match, focused on its heading, and leaves the plain address', async () => {
    const w = await open(() => json(200, match()))
    expect(w.get('h1').text()).toBe('Edit match')
    expect(document.activeElement).toBe(w.get('h1').element)
    expect(address(w)).toBe(DETAILS)
  })

  it('shows a teammate’s match read-only, with no form', async () => {
    const w = await open(() => json(200, teammate()))
    expect(w.get('h1').text()).toBe('Match details')
    expect(w.find('form').exists()).toBe(false)
    expect(w.get('.mt-alert--info').text()).toContain('read-only')
    expect(address(w)).toBe(DETAILS)
  })

  it.each(['Save changes', 'Cancel'])(
    'shows the details after %s, not the form again',
    async (b) => {
      const w = await open(() => json(200, match()))
      if (b === 'Save changes') await w.get('textarea').setValue('Edited note')
      byText(b)!.click()
      await flushPromises()
      expect(w.get('h1').text()).toBe('Match details')
      expect(w.text().includes('Changes saved')).toBe(b === 'Save changes')
      expect(document.activeElement).toBe(byText('Edit match'))
      expect(address(w)).toBe(DETAILS)
    },
  )

  it('does not open the form on another match opened before the first one loaded', async () => {
    const w = await open(() => apiError(500, 'internal'))
    w.fetch.mockImplementation(async () => json(200, match({ id: 'x2' })))
    await w.router.push(teamRoute('/matches/x2'))
    await flushPromises()
    expect(w.get('h1').text()).toBe('Match details')
  })

  it('never cancels a page change the viewer started while the match was loading', async () => {
    let up = false
    const w = await open(() => (up ? json(200, match()) : apiError(500, 'internal')))
    let arrive = () => {}
    w.router.beforeEach((to) =>
      to.name === 'decks' ? new Promise<void>((resolve) => (arrive = resolve)) : undefined,
    )
    up = true
    byText('Try again')!.click()
    const leaving = w.router.push(teamRoute('/decks'))
    await flushPromises() // the match has loaded; Decks has not
    arrive()
    await leaving
    expect(w.router.currentRoute.value.name).toBe('decks')
  })

  it('still opens the form when the match loads on the second try', async () => {
    let up = false
    const w = await open(() => (up ? json(200, match()) : apiError(500, 'internal')))
    expect(w.find('form').exists()).toBe(false)
    up = true
    byText('Try again')!.click()
    await flushPromises()
    expect(w.get('h1').text()).toBe('Edit match')
  })
})

describe('match details: teammate opponent (#421)', () => {
  const jordan = { membershipId: 'p3', displayName: 'Jordan Lee' }
  const roster = {
    members: [
      {
        ...jordan,
        role: 'member',
        status: 'removed',
        removedAt: '2026-12-01T00:00:00Z',
        isSelf: false,
      },
      {
        membershipId: 'p2',
        displayName: 'Priya Nair',
        role: 'member',
        status: 'active',
        removedAt: null,
        isSelf: false,
      },
    ],
  }
  const catalog = {
    archetypes: [{ id: 'a2', format: 'pioneer', displayName: 'Izzet Phoenix', canonicalId: 'a2' }],
  }
  const answer =
    (m: ListedMatch, patched: unknown[] = []): Answer =>
    (method, url) => {
      if (url === `${TEAM_API}/members`) return json(200, roster)
      if (url.startsWith(`${TEAM_API}/archetypes?`)) return json(200, catalog)
      if (url !== `${TEAM_API}/matches/x1`) return undefined
      if (method === 'PATCH') patched.push(true)
      return json(200, m)
    }

  it('shows no teammate row, and loads no roster, for a match without one', async () => {
    const w = await mountAt('/matches/x1', answer(match()))
    expect(w.findAll('dt').map((d) => d.text())).not.toContain('Teammate opponent')
    expect(w.fetch.mock.calls.some(([u]) => u === `${TEAM_API}/members`)).toBe(false)
  })

  it('shows the teammate after Opponent, marked Former member once they have left', async () => {
    const w = await mountAt('/matches/x1', answer(match({ opponentMember: jordan })))
    const terms = w.findAll('dt').map((d) => d.text())
    expect(terms.indexOf('Teammate opponent')).toBe(terms.indexOf('Opponent') + 1)
    expect(w.findAll('dd')[terms.indexOf('Teammate opponent')]!.text()).toBe(
      'Jordan Lee Former member (left out of team results by default)',
    )
  })

  it('pre-fills the edit with the stored teammate and clears it by omitting opponentMember', async () => {
    const w = await mountAt('/matches/x1', answer(match({ opponentMember: jordan })))
    const bodies: Record<string, unknown>[] = []
    const base = w.fetch.getMockImplementation()!
    w.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') bodies.push(JSON.parse(String(init.body)))
      return base(url, init)
    })
    byText('Edit match')!.click()
    await flushPromises()
    expect(w.get('[aria-labelledby="teammate-label"] .mt-selection__text').text()).toBe(
      'Jordan Lee Former member',
    )
    await w.get('[aria-label="Clear teammate opponent"]').trigger('click')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).not.toHaveProperty('opponentMember')
    expect(bodies[0]).toMatchObject({ version: 1 })
    // The details and the edit share one roster request.
    expect(w.fetch.mock.calls.filter(([u]) => u === `${TEAM_API}/members`)).toHaveLength(1)
  })

  it('shows a server teammate error on the chip, with the edit alert, focused on Clear', async () => {
    const priya = { membershipId: 'p2', displayName: 'Priya Nair' }
    const w = await mountAt('/matches/x1', (method, url) =>
      method === 'PATCH'
        ? json(422, {
            error: {
              code: 'validation_failed',
              message: 'x',
              requestId: 'r',
              fieldErrors: { opponentMember: [{ code: 'opponent_member_invalid', message: 'x' }] },
            },
          })
        : answer(match({ opponentMember: priya }))(method, url),
    )
    byText('Edit match')!.click()
    await flushPromises()
    const note = document.querySelector('textarea')!
    note.value = 'Edited note'
    note.dispatchEvent(new Event('input'))
    byText('Save changes')!.click()
    await flushPromises()
    expect(w.get('[role="alert"]').text()).toContain(
      'Check the teammate opponent, then save again.',
    )
    expect(w.get('#teammate-error').text()).toBe(
      "Priya Nair isn't on the team any more. Clear this, or choose another teammate.",
    )
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Clear teammate opponent')
    expect(w.get('.mt-selection.mt-input--invalid').text()).toContain('Priya Nair')
  })
})

describe('match details: platform, play context, and play or draw (#551)', () => {
  const ALL = {
    platform: 'magic_online',
    playContext: 'league_or_ladder',
    playDraw: 'play',
  } as const
  const NONE = { platform: null, playContext: null, playDraw: null }
  const CHIP = 'Change details: Magic Online, League or ladder, On the play'
  const refuse = (status: number, code: string, fieldErrors?: object) => () =>
    json(status, { error: { code, message: 'x', requestId: 'r', fieldErrors } })

  async function open(
    loaded: ListedMatch,
    { on = true, patch = () => json(200, loaded) }: { on?: boolean; patch?: () => Response } = {},
  ) {
    const w = await mountAt(
      '/matches/x1',
      (_method, url) => {
        if (url.startsWith(`${TEAM_API}/archetypes?`)) return json(200, { archetypes: [] })
        return url === `${TEAM_API}/matches/x1` ? json(200, loaded) : undefined
      },
      false,
      false,
      undefined,
      { matchDetails: on },
    )
    const bodies = answerPatch(w, patch)
    const press = async (name: string) => {
      byText(name)!.click()
      await flushPromises()
    }
    const radio = (name: string) =>
      w.findAll('#details-panel [role="radio"]').find((r) => r.text() === name)!
    return Object.assign(w, {
      bodies,
      press,
      radio,
      rows: () => w.findAll('dt').map((dt, i) => [dt.text(), w.findAll('dd')[i]!.text()]),
      chip: () => w.find('.md-chip__open'),
      checked: () => w.findAll('#details-panel [aria-checked="true"]').map((r) => r.text()),
      async edit() {
        await press('Edit match')
      },
      async save() {
        await w.get('form').trigger('submit')
        await flushPromises()
      },
    })
  }

  it.each([
    ['your own match', match(ALL)],
    ['a teammate’s match, read-only', teammate(ALL)],
  ])('lists the values between Games and Note on %s', async (_which, loaded) => {
    const w = await open(loaded)
    const rows = w.rows()
    expect(rows.slice(rows.findIndex(([term]) => term === 'Games') + 1, -1)).toEqual([
      ['Play or draw', 'On the play in game 1'],
      ['Platform', 'Magic Online'],
      ['Play context', 'League or ladder'],
      ['Note', 'Boarded in 2 Duress.'],
    ])
    expect(!!byText('Edit match')).toBe(loaded.isOwn)
  })

  it.each([
    ['platform', 'Platform'],
    ['playContext', 'Play context'],
    ['playDraw', 'Play or draw'],
  ] as const)('shows only the row for %s when only it is set', async (field, term) => {
    const w = await open(match({ ...NONE, [field]: ALL[field] }))
    const terms = w.rows().map(([t]) => t)
    expect(terms.filter((t) => ['Platform', 'Play context', 'Play or draw'].includes(t!))).toEqual([
      term,
    ])
  })

  it('looks the same with the flag on as off when nothing is recorded', async () => {
    const rows = async (on: boolean) => (await open(match(), { on })).rows()
    expect(await rows(true)).toEqual(await rows(false))
  })

  it('with the flag off, shows no values or controls, and an edit sends none of the three', async () => {
    const w = await open(match(ALL), { on: false })
    expect(w.get('.mx-page').text()).not.toMatch(/Platform|Play context|Play or draw|Magic Online/)
    await w.edit()
    expect(w.get('form').html()).not.toMatch(/details-|Add details|Magic Online/)
    await w.get('textarea').setValue('Edited note')
    await w.save()
    expect(w.bodies).toHaveLength(1)
    for (const field of Object.keys(ALL)) expect(w.bodies[0]).not.toHaveProperty(field)
  })

  it('starts the edit from the stored values, between the teammate choice and the note', async () => {
    const w = await open(match(ALL))
    await w.edit()
    expect(w.chip().text()).toBe(CHIP)
    const html = w.get('.mt-logger__fields').html()
    const at = (text: string) => html.indexOf(text)
    expect(at('Opponent was a teammate')).toBeLessThan(at('details-label'))
    expect(at('details-label')).toBeLessThan(at('<textarea'))
    await w.chip().trigger('click')
    expect(w.checked()).toEqual(['Magic Online', 'League or ladder', 'On the play'])
  })

  it('starts the edit empty when nothing is recorded', async () => {
    const w = await open(match())
    await w.edit()
    expect(w.chip().exists()).toBe(false)
    await w.press('Add details (optional)')
    expect(w.checked()).toEqual(['Not set', 'Not set', 'Not set'])
  })

  it('starts empty and sends no details while the last logged match’s are remembered (#730)', async () => {
    const { membershipId } = buildBootstrap().viewer
    const { platform, playContext } = ALL
    const last = { platform, playContext, savedAt: Date.now() }
    const w = await open(match())
    localStorage.setItem(`mt:last-details:${membershipId}`, JSON.stringify(last))
    expect(readLastDetails(membershipId)).toEqual(last)
    await w.edit()
    expect(w.chip().exists()).toBe(false)
    await w.get('textarea').setValue('Edited note')
    await w.save()
    expect(w.bodies).toHaveLength(1)
    for (const field of Object.keys(ALL)) expect(w.bodies[0]).not.toHaveProperty(field)
  })

  it('sends no details when only the note changed, so a tab still open when the flag goes off can save', async () => {
    const w = await open(match(ALL))
    await w.edit()
    await w.get('textarea').setValue('Edited note')
    await w.save()
    expect(w.bodies).toHaveLength(1)
    for (const field of Object.keys(ALL)) expect(w.bodies[0]).not.toHaveProperty(field)
  })

  it.each([
    ['platform', 0],
    ['playContext', 1],
    ['playDraw', 2],
  ] as const)('sends only %s, as null, when only it is cleared', async (field, index) => {
    const w = await open(match(ALL))
    await w.edit()
    await w.chip().trigger('click')
    await w.findAll('#details-panel [data-value=""]')[index]!.trigger('click')
    await w.save()
    const sent = Object.entries(w.bodies[0]!).filter(([key]) => key in ALL)
    expect(sent).toEqual([[field, null]])
  })

  it('sets, changes and clears values in one save, with a cleared one sent as null', async () => {
    const w = await open(match({ ...ALL, playDraw: null }))
    await w.edit()
    await w.chip().trigger('click')
    await w.radio('Paper').trigger('click')
    await w.findAll('#details-panel [data-value=""]')[1]!.trigger('click')
    await w.radio('On the draw').trigger('click')
    await w.save()
    expect(w.bodies).toHaveLength(1)
    expect(w.bodies[0]).toMatchObject({ platform: 'paper', playContext: null, playDraw: 'draw' })
  })

  it('sends a chosen play context', async () => {
    const w = await open(match(ALL))
    await w.edit()
    await w.chip().trigger('click')
    await w.radio('Tournament').trigger('click')
    await w.save()
    expect(w.bodies[0]).toMatchObject({ playContext: 'tournament' })
  })

  it('sends null for all three after the cross', async () => {
    const w = await open(match(ALL))
    await w.edit()
    await w.get('[aria-label="Clear details"]').trigger('click')
    await w.save()
    expect(w.bodies[0]).toMatchObject(NONE)
  })

  it('counts a changed detail as unsaved, and one put back as unchanged', async () => {
    const asked = vi.fn(() => false)
    const w = await open(match(ALL))
    vi.stubGlobal('confirm', asked)
    await w.edit()
    await w.chip().trigger('click')
    await w.radio('Paper').trigger('click')
    await w.press('Cancel')
    expect(asked).toHaveBeenCalledOnce()
    await w.radio('Magic Online').trigger('click')
    await w.save()
    expect(w.bodies).toHaveLength(0)
    expect(w.get('h1').text()).toBe('Match details')
  })

  it.each([
    ['platform', 0],
    ['playContext', 1],
    ['playDraw', 2],
  ] as const)('shows a refused %s at its group, opened and focused', async (field, index) => {
    const w = await open(match(ALL), {
      patch: refuse(422, 'validation_failed', { [field]: [{ code: 'invalid', message: 'x' }] }),
    })
    await w.edit()
    await w.get('textarea').setValue('Edited note')
    await w.save()
    expect(w.get('[role="alert"]').text()).toContain('Check the details, then save again.')
    const groups = w.findAll('#details-panel [role="radiogroup"]')
    expect(groups.map((g) => g.attributes('aria-invalid'))).toEqual(
      groups.map((_, i) => (i === index ? 'true' : undefined)),
    )
    expect(w.find(`#details-${field}-error`).exists()).toBe(true)
    expect(document.activeElement).toBe(groups[index]!.get('[aria-checked="true"]').element)
  })

  it('names the teammate first when a detail is refused too', async () => {
    const refused = [{ code: 'invalid', message: 'x' }]
    const w = await open(
      match({ ...ALL, opponentMember: { membershipId: 'p2', displayName: 'Priya Nair' } }),
      { patch: refuse(422, 'validation_failed', { platform: refused, opponentMember: refused }) },
    )
    await w.edit()
    await w.get('textarea').setValue('Edited note')
    await w.save()
    expect(w.find('#teammate-error').exists()).toBe(true)
    expect(w.find('#details-platform-error').exists()).toBe(true)
    expect(w.get('[role="alert"]').text()).toContain(
      'Check the teammate opponent, then save again.',
    )
  })

  it('keeps the chosen values when the match changed somewhere else', async () => {
    const w = await open(match(ALL), { patch: refuse(409, 'stale_edit') })
    await w.edit()
    await w.chip().trigger('click')
    await w.radio('Paper').trigger('click')
    await w.save()
    expect(w.get('.mt-alert--warning').text()).toContain('This match changed somewhere else')
    expect(w.checked()).toEqual(['Paper', 'League or ladder', 'On the play'])
  })

  describe('switched off while the edit is open (#705)', () => {
    const DROPPED =
      "Your changes are still here, except the details, which can't be saved right now. Try again to save the rest."

    /** Refuses details from the first save on; `stillThere` answers the check for the match. */
    async function editAndSave(
      stillThere: () => Response,
      { refreshed = () => json(200, buildBootstrap()), detail = true, rest = true } = {},
    ) {
      const saved = match({ ...ALL, note: 'Edited note', version: 2 })
      const w = await open(match(ALL))
      const base = w.fetch.getMockImplementation()!
      const bodies: Record<string, unknown>[] = []
      w.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
        if (init?.method === 'PATCH') {
          bodies.push(JSON.parse(String(init.body)))
          const named = Object.keys(ALL).some((field) => field in bodies.at(-1)!)
          return named || !detail ? apiError(404, 'not_found') : json(200, saved)
        }
        if (bodies.length && url.endsWith('/bootstrap')) return refreshed()
        if (bodies.length && url === `${TEAM_API}/matches/x1`) return stillThere()
        return base(url, init)
      })
      await w.edit()
      if (rest) {
        await w.get('textarea').setValue('Edited note')
        await w.press('Undo game 3')
        await w.press('Loss')
        await w.get('[aria-label="Clear opponent"]').trigger('click')
        await w.press("Don't know? Mark as Unknown")
      }
      if (detail) {
        await w.chip().trigger('click')
        await w.radio('Paper').trigger('click')
      }
      await w.save()
      return Object.assign(w, { bodies })
    }
    const entered = (w: Awaited<ReturnType<typeof editAndSave>>) => {
      expect(w.get('h1').text()).toBe('Edit match')
      expect((w.get('textarea').element as HTMLTextAreaElement).value).toBe('Edited note')
      expect(w.get('.mt-logger__fields').text()).toContain('Unknown archetype')
      expect(w.get('.mt-logger__fields').attributes('inert')).toBeUndefined()
    }

    it('keeps the edit when the match still exists, and saves the rest on the next try', async () => {
      const w = await editAndSave(() => json(200, match(ALL)))
      entered(w)
      const alert = w.get('[role="alert"]').text()
      expect(alert).toContain("Couldn't save your changes")
      expect(alert).toContain(DROPPED)
      expect(w.find('#details-panel').exists()).toBe(false)
      expect(document.activeElement).toBe(byText('Try again'))
      await w.save()
      expect(w.bodies).toHaveLength(2)
      expect(w.bodies[1]).toMatchObject({
        note: 'Edited note',
        opponent: { kind: 'unknown' },
        result: { mode: 'games', games: ['W', 'L', 'L'] },
      })
      for (const field of Object.keys(ALL)) expect(w.bodies[1]).not.toHaveProperty(field)
      expect(w.get('.mt-alert--success').text()).toContain('Changes saved')
    })

    it('shows Not found when the match really was deleted, without re-reading the features', async () => {
      const refreshed = vi.fn(() => json(200, buildBootstrap()))
      const w = await editAndSave(() => apiError(404, 'not_found'), { refreshed })
      expect(w.get('h1').text()).toBe('Match not found')
      expect(refreshed).not.toHaveBeenCalled()
    })

    it('keeps everything entered, details included, when the checks fail too', async () => {
      const down = () => apiError(503, 'unavailable')
      const w = await editAndSave(down, { refreshed: down })
      entered(w)
      expect(w.checked()).toEqual(['Paper', 'League or ladder', 'On the play'])
      expect(w.get('[role="alert"]').text()).toContain(
        'Your changes are still here. Try again. If it keeps failing, reload the page.',
      )
    })

    it('offers no retry for the rest when only the details were changed', async () => {
      const w = await editAndSave(() => json(200, match(ALL)), { rest: false })
      expect(w.get('h1').text()).toBe('Edit match')
      expect(w.get('[role="alert"]').text()).toContain(
        "Details can't be saved right now, and you didn't change anything else. Cancel to go back to the match.",
      )
      await w.press('Cancel')
      expect(w.get('h1').text()).toBe('Match details')
      expect(w.bodies).toHaveLength(1)
    })

    it('blames the details only when some were changed', async () => {
      const w = await editAndSave(() => json(200, match(ALL)), { detail: false })
      entered(w)
      expect(w.get('[role="alert"]').text()).not.toContain('details')
    })
  })
})

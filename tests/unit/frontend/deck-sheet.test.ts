// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { Archetype } from '../../../shared/contracts/archetypes'
import type { TeamDeck } from '../../../shared/contracts/decks'
import { LOAD_TIMEOUT_MS } from '../../../src/lib/api'
import { CONNECTION_TEXT, SERVER_TEXT } from '../../../src/lib/errorText'
import DecksPage from '../../../src/pages/DecksPage.vue'
import {
  bootstrapFixture,
  readySession,
  stallRequests,
  API_PREFIX,
  teamRoute,
  teamTestRoutes,
  TEAM_ROUTE,
} from './session-fixture'

const me = bootstrapFixture.viewer.membershipId
const deck = (id: string, over: Partial<TeamDeck> = {}): TeamDeck => ({
  id,
  name: `Deck ${id}`,
  format: 'pioneer',
  archetype: { id: 'p1', displayName: 'Rakdos Midrange' },
  owner: { membershipId: me, displayName: 'Sam', formerMember: false },
  archivedAt: null,
  hasMatches: false,
  matchCount: 0,
  version: 3,
  ...over,
})
/** Writes answer with a plain deck (no `formerMember`, no `matchCount`). */
const saved = (d: TeamDeck) => {
  const { matchCount, ...rest } = d
  void matchCount
  return { ...rest, owner: { membershipId: me, displayName: 'Sam' } }
}
const arch = (id: string, displayName: string, format = 'pioneer'): Archetype => ({
  id,
  format: format as Archetype['format'],
  displayName,
  canonicalId: id,
})
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const apiError = (status: number, code: string, fieldErrors?: object) =>
  json(status, {
    error: { code, message: 'Nope.', requestId: 'r', ...(fieldErrors && { fieldErrors }) },
  })

const boom = () => json(500, { error: { code: 'internal', message: 'boom', requestId: 'r' } })

type Route = (
  method: string,
  path: string,
  body: unknown,
  init?: RequestInit,
) => Response | Promise<Response> | undefined
const catalogs: Record<string, Archetype[]> = {
  pioneer: [arch('p1', 'Rakdos Midrange'), arch('p2', 'Boros Convoke')],
  modern: [arch('m1', 'Boros Energy', 'modern')],
}

async function setup(url: string, list: TeamDeck[], route: Route = () => undefined) {
  await readySession() // also clears the archetype catalogs from the last test
  const fetch = vi.fn(async (u: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const path = u.replace(API_PREFIX, '')
    const body = init?.body ? JSON.parse(init.body as string) : undefined
    const answer = route(method, path, body, init)
    if (answer) return answer
    if (path.startsWith('/archetypes?format=')) {
      return json(200, { archetypes: catalogs[path.split('=')[1]!] })
    }
    return json(200, { decks: list })
  })
  vi.stubGlobal('fetch', fetch)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: teamTestRoutes({ decks: DecksPage }),
  })
  await router.push(teamRoute(url))
  const wrapper = mount(
    { template: '<RouterView />' },
    { global: { plugins: [router] }, attachTo: document.body },
  )
  await flushPromises()
  const calls = () =>
    fetch.mock.calls
      .map(([u, i]) => `${i?.method ?? 'GET'} ${u.replace(API_PREFIX, '')}`)
      .filter((c) => !c.startsWith('GET /archetypes'))
  return { wrapper, router, fetch, calls }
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
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const sheet = () =>
  document.querySelector<HTMLDialogElement>('dialog[aria-labelledby="deck-sheet-title"]')
const form = () => document.querySelector('form.dk-form')!
const byText = (text: string, root: ParentNode = document) =>
  [...root.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent?.trim() === text,
  )

async function chooseArchetype(wrapper: ReturnType<typeof mount>, typed: string, option: string) {
  const input = wrapper.get('#deck-arch-input')
  await input.trigger('focus')
  await input.setValue(typed)
  const li = [...document.querySelectorAll('#deck-arch-list [role="option"]')].find((o) =>
    o.textContent?.includes(option),
  )!
  li.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
  await flushPromises()
}

describe('deck sheet: create', () => {
  it('validates on Save with a summary, then creates the deck and names it', async () => {
    const { wrapper, router, calls, fetch } = await setup('/decks?new=1', [deck('1')], (m, p) =>
      m === 'POST' && p === '/decks'
        ? json(
            201,
            saved(
              deck('9', {
                name: 'Boros Convoke',
                archetype: { id: 'p2', displayName: 'Boros Convoke' },
              }),
            ),
          )
        : undefined,
    )
    expect(sheet()?.hasAttribute('open')).toBe(true)
    expect(document.activeElement?.id).toBe('deck-name')
    expect(document.querySelector('#deck-sheet-title')?.textContent).toBe('New deck')

    await wrapper.get('form.dk-form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Check 3 fields')
    expect(wrapper.get('[role="alert"]').text()).toContain(
      'Name the deck, choose a format and choose an archetype.',
    )
    expect(document.activeElement?.id).toBe('deck-name')

    await wrapper.get('#deck-name').setValue('deck 1') // my existing "Deck 1", any case
    await wrapper.get('form.dk-form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('#deck-name-error').text()).toContain(
      'You already have a deck called “deck 1”. Choose another name.',
    )

    await wrapper.get('#deck-name').setValue('Boros Convoke')
    await byText('Pioneer')!.click()
    await flushPromises()
    await chooseArchetype(wrapper, 'boros', 'Boros Convoke')
    await wrapper.get('form.dk-form').trigger('submit')
    await flushPromises()

    const post = fetch.mock.calls.find(([, i]) => i?.method === 'POST')!
    expect(JSON.parse(post[1]!.body as string)).toEqual({
      name: 'Boros Convoke',
      format: 'pioneer',
      archetypeId: 'p2',
      idempotencyKey: expect.any(String),
    })
    expect(calls().slice(-2)).toEqual(['POST /decks', 'GET /decks'])
    expect(router.currentRoute.value.query).toEqual({})
    expect(sheet()).toBeNull()
    expect(wrapper.text()).toContain('Deck created: Boros Convoke')
    expect(wrapper.find(`[role="status"] a[href="${TEAM_ROUTE}"]`).text()).toBe('Log a match')
    expect(document.activeElement?.textContent?.trim()).toBe('New deck')
  })

  it('moves the format with arrow keys and clears the archetype on a change', async () => {
    const { wrapper } = await setup('/decks?new=1', [])
    const radios = () => wrapper.findAll('[role="radio"]')
    expect(radios().map((r) => r.attributes('tabindex'))).toEqual(['0', '-1', '-1'])
    await radios()[2]!.trigger('click')
    await flushPromises()
    await chooseArchetype(wrapper, 'rak', 'Rakdos Midrange')
    expect(wrapper.text()).toContain('Rakdos Midrange')

    await radios()[2]!.trigger('keydown', { key: 'ArrowRight' })
    await flushPromises()
    expect(radios()[0]!.attributes('aria-checked')).toBe('true')
    expect(document.activeElement?.textContent?.trim()).toBe('Modern')
    expect(wrapper.find('#deck-arch-input').attributes('placeholder')).toBe(
      'Search Modern archetypes',
    )
    expect(wrapper.text()).not.toContain('Unknown')
  })

  it('selects an existing archetype instead of a duplicate, and says so', async () => {
    const { wrapper } = await setup('/decks?new=1', [], (m, p) =>
      m === 'POST' && p === '/archetypes'
        ? json(200, { archetype: arch('p9', 'Izzet Phoenix'), created: false })
        : undefined,
    )
    await byText('Pioneer')!.click()
    await flushPromises()
    await chooseArchetype(wrapper, 'Izzet Phoenix', 'Create')
    expect(wrapper.get('[role="group"] .mt-selection__text').text()).toBe('Izzet Phoenix')
    expect(wrapper.text()).toContain(
      "“Izzet Phoenix” already exists in Pioneer, so it's selected instead of creating a duplicate.",
    )
  })

  it('keeps every field when saving fails, and offers Try again', async () => {
    const { wrapper } = await setup('/decks?new=1', [], (m) =>
      m === 'POST' ? new Response('<html>', { status: 502 }) : undefined,
    )
    await wrapper.get('#deck-name').setValue('Mono-Red')
    await byText('Pioneer')!.click()
    await flushPromises()
    await chooseArchetype(wrapper, 'rak', 'Rakdos Midrange')
    await wrapper.get('form.dk-form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain("Couldn't save the deck")
    expect(wrapper.get('.mt-button--save').text()).toBe('Try again')
    expect((wrapper.get('#deck-name').element as HTMLInputElement).value).toBe('Mono-Red')
    expect(sheet()?.hasAttribute('open')).toBe(true)
  })
})

it('says so when the archetypes never load, and keeps the fields (#574)', async () => {
  const { silent, expire } = stallRequests(LOAD_TIMEOUT_MS)
  const { wrapper } = await setup('/decks?new=1', [], (_m, path, _body, init) =>
    path.startsWith('/archetypes?') ? silent(init) : undefined,
  )
  await wrapper.get('#deck-name').setValue('My deck')
  await wrapper.get('[role="radio"]').trigger('click')
  expect(sheet()!.textContent).not.toContain("Couldn't load the archetypes")
  expire()
  await flushPromises()
  expect(sheet()!.textContent).toContain("Couldn't load the archetypes")
  expect(wrapper.get<HTMLInputElement>('#deck-name').element.value).toBe('My deck')
  expect(wrapper.get('[role="radio"]').attributes('aria-checked')).toBe('true')
})

describe('deck sheet: an archetype created while the player waits (#591)', () => {
  const LOAD_FAILED = "Couldn't load the archetypes"
  const CREATE_FAILED = "Couldn't create the archetype"
  const chosen = () => document.querySelector('[role="group"] .mt-selection__text')?.textContent
  const exists = () => json(200, { archetype: arch('p9', 'Izzet Phoenix'), created: false })

  /** Creates "Izzet Phoenix" in Pioneer. The create waits for `finish`, which gives its answer. */
  async function createPhoenix(
    list: () => Response | Promise<Response> | undefined = () => undefined,
  ) {
    let finish: (answer: Response) => Promise<void>
    const { wrapper } = await setup('/decks?new=1', [], (m, p) => {
      if (p.startsWith('/archetypes?')) return list()
      if (m !== 'POST') return undefined
      return new Promise((resolve) => {
        finish = async (answer) => {
          resolve(answer)
          await flushPromises()
        }
      })
    })
    await byText('Pioneer')!.click()
    await flushPromises()
    await chooseArchetype(wrapper, 'Izzet Phoenix', 'Create')
    const clear = () => wrapper.get('[aria-label="Clear archetype"]').trigger('click')
    return { wrapper, clear, finish: (answer: Response) => finish(answer) }
  }

  it.each([
    ['answers', exists],
    ['fails', boom],
  ])('keeps the archetype picked meanwhile when the create %s', async (_name, answer) => {
    const { wrapper, finish } = await createPhoenix()
    await chooseArchetype(wrapper, 'rak', 'Rakdos Midrange')
    await finish(answer())
    expect(chosen()).toBe('Rakdos Midrange')
    expect(wrapper.text()).not.toContain('already exists')
    expect(wrapper.text()).not.toContain(CREATE_FAILED)
  })

  it.each([
    ['answers', exists],
    ['fails', boom],
  ])(
    'keeps the field clear when it was cleared meanwhile and the create %s',
    async (_n, answer) => {
      const { wrapper, clear, finish } = await createPhoenix()
      await chooseArchetype(wrapper, 'rak', 'Rakdos Midrange')
      await clear()
      await finish(answer())
      expect(chosen()).toBeUndefined()
      expect(wrapper.text()).not.toContain('already exists')
      expect(wrapper.text()).not.toContain(CREATE_FAILED)
    },
  )

  it('suggests the created archetype even when another was picked meanwhile', async () => {
    const { wrapper, clear, finish } = await createPhoenix()
    await chooseArchetype(wrapper, 'rak', 'Rakdos Midrange')
    await finish(json(201, { archetype: arch('p9', 'Izzet Phoenix'), created: true }))
    await clear()
    await wrapper.get('#deck-arch-input').setValue('izzet')
    const options = wrapper.findAll('#deck-arch-list [role="option"]').map((o) => o.text())
    expect(options).toContain('Izzet Phoenix')
  })

  it('selects the created archetype, or says the create failed, when nothing changed', async () => {
    const first = await createPhoenix()
    await first.finish(boom())
    expect(first.wrapper.text()).toContain(CREATE_FAILED)
    await chooseArchetype(first.wrapper, 'Izzet Phoenix', 'Create')
    expect(first.wrapper.text()).not.toContain(CREATE_FAILED)
    await first.finish(exists())
    expect(chosen()).toBe('Izzet Phoenix')
    expect(first.wrapper.text()).toContain('“Izzet Phoenix” already exists in Pioneer')
  })

  it('keeps the typed name after a failed create, and drops it once one succeeds (#606)', async () => {
    const { wrapper, clear, finish } = await createPhoenix()
    const box = () => wrapper.get<HTMLInputElement>('#deck-arch-input').element.value
    await finish(boom())
    expect(box()).toBe('Izzet Phoenix')
    await chooseArchetype(wrapper, 'Izzet Phoenix', 'Create')
    await finish(exists())
    await clear()
    expect(box()).toBe('')
  })

  it('selects it, and allows another create, while the list never answers', async () => {
    const { wrapper, clear, finish } = await createPhoenix(() => new Promise(() => {}))
    await finish(exists())
    expect(chosen()).toBe('Izzet Phoenix')
    await clear()
    expect(wrapper.get('#deck-arch-input').attributes('aria-busy')).toBeUndefined()
  })

  it('says the list failed whenever no archetype is chosen, until a list loads', async () => {
    let list: () => Response | undefined = boom
    const { wrapper, clear, finish } = await createPhoenix(() => list())
    expect(wrapper.text()).toContain(LOAD_FAILED)
    await finish(exists())
    expect(wrapper.text()).not.toContain(LOAD_FAILED)
    await clear()
    expect(wrapper.text()).toContain(LOAD_FAILED)
    await wrapper.get('form.dk-form').trigger('submit') // "choose an archetype" is in the summary
    expect(wrapper.get('#deck-arch-error').text()).toContain(LOAD_FAILED)

    list = () => undefined // loads from now on
    await chooseArchetype(wrapper, 'Izzet Phoenix', 'Create')
    await finish(exists())
    await clear()
    expect(wrapper.text()).not.toContain(LOAD_FAILED)
  })

  it.each([
    ['answers', exists],
    ['fails', boom],
  ])('ignores a create that %s after the format changed', async (_name, answer) => {
    const { wrapper, finish } = await createPhoenix()
    await byText('Modern')!.click()
    await finish(answer())
    expect(chosen()).toBeUndefined()
    expect(wrapper.text()).not.toContain('already exists')
    expect(wrapper.text()).not.toContain(CREATE_FAILED)
  })

  it('drops a failed create once another archetype was picked, or the format changed', async () => {
    const { wrapper, clear, finish } = await createPhoenix()
    await finish(boom())
    await chooseArchetype(wrapper, 'rak', 'Rakdos Midrange')
    await clear()
    expect(wrapper.text()).not.toContain(CREATE_FAILED)

    await chooseArchetype(wrapper, 'Izzet Phoenix', 'Create')
    await finish(boom())
    expect(wrapper.text()).toContain(CREATE_FAILED)
    await byText('Modern')!.click()
    expect(wrapper.text()).not.toContain(CREATE_FAILED)
  })

  it.each([
    ['answers', () => json(200, { archetypes: catalogs.pioneer })],
    ['fails', boom],
  ])("ignores another format's list that %s late", async (_name, answer) => {
    let pioneer!: (answer: Response) => void
    const { wrapper } = await setup('/decks?new=1', [], (_m, p) =>
      p === '/archetypes?format=pioneer' ? new Promise((r) => (pioneer = r)) : undefined,
    )
    await byText('Pioneer')!.click()
    await byText('Modern')!.click()
    await flushPromises()
    pioneer(answer())
    await flushPromises()
    expect(wrapper.text()).not.toContain(LOAD_FAILED)
    await wrapper.get('#deck-arch-input').trigger('focus')
    expect(wrapper.get('#deck-arch-list').text()).toBe('Boros Energy')
  })

  it('says nothing matches only for a format whose list has loaded (#599)', async () => {
    let modern!: (answer: Response) => void
    const { wrapper } = await setup('/decks?new=1', [], (_m, p) =>
      p === '/archetypes?format=modern' ? new Promise((r) => (modern = r)) : undefined,
    )
    await byText('Pioneer')!.click()
    await flushPromises()
    await wrapper.get('#deck-arch-input').setValue('Zzz')
    expect(wrapper.text()).toContain('No Pioneer archetype matches “Zzz”.')
    await byText('Modern')!.click()
    await flushPromises()
    expect(wrapper.text()).not.toContain('archetype matches “Zzz”.')
    modern(json(200, { archetypes: catalogs.modern }))
    await flushPromises()
    expect(wrapper.text()).toContain('No Modern archetype matches “Zzz”.')
  })

  it("ignores an old format's late list when saying nothing matches (#599)", async () => {
    const held = new Map<string, (answer: Response) => void>()
    const { wrapper } = await setup('/decks?new=1', [], (_m, p) =>
      p.startsWith('/archetypes?') ? new Promise((r) => held.set(p.split('=')[1]!, r)) : undefined,
    )
    await byText('Pioneer')!.click()
    await flushPromises()
    await wrapper.get('#deck-arch-input').setValue('Zzz')
    await byText('Modern')!.click()
    await flushPromises()
    held.get('pioneer')!(json(200, { archetypes: catalogs.pioneer }))
    await flushPromises()
    expect(wrapper.text()).not.toContain('archetype matches “Zzz”.')
    held.get('modern')!(json(200, { archetypes: catalogs.modern }))
    await flushPromises()
    expect(wrapper.text()).toContain('No Modern archetype matches “Zzz”.')
  })

  it("drops a list's failure as soon as the format changes", async () => {
    const { wrapper } = await setup('/decks?new=1', [], (_m, p) =>
      p === '/archetypes?format=pioneer'
        ? boom()
        : p === '/archetypes?format=modern'
          ? new Promise(() => {})
          : undefined,
    )
    await byText('Pioneer')!.click()
    await flushPromises()
    expect(wrapper.text()).toContain(LOAD_FAILED)
    await byText('Modern')!.click()
    await flushPromises()
    expect(wrapper.text()).not.toContain(LOAD_FAILED)
  })
})

describe('deck sheet: fixed error text', () => {
  const alertText = () => document.querySelector('[role="alert"]')?.textContent ?? ''

  it('says to check the connection when creating fails offline', async () => {
    const { wrapper } = await setup('/decks?new=1', [], (m) => {
      if (m === 'POST') throw new TypeError('offline')
    })
    await wrapper.get('#deck-name').setValue('Mono-Red')
    await byText('Pioneer')!.click()
    await flushPromises()
    await chooseArchetype(wrapper, 'rak', 'Rakdos Midrange')
    await wrapper.get('form.dk-form').trigger('submit')
    await flushPromises()
    expect(alertText()).toContain(`Your entry is still here. ${CONNECTION_TEXT}`)
  })

  it('shows the fixed server text, never the raw message, when saving an edit fails', async () => {
    const { wrapper } = await setup('/decks?edit=1', [deck('1')], (m) =>
      m === 'PATCH' ? boom() : undefined,
    )
    await wrapper.get('#deck-name').setValue('Renamed')
    await wrapper.get('form.dk-form').trigger('submit')
    await flushPromises()
    expect(alertText()).toContain(`Your entry is still here. ${SERVER_TEXT}`)
    expect(alertText()).not.toContain('boom')
  })

  it('shows the fixed server text when archiving fails', async () => {
    await setup('/decks?edit=1', [deck('1', { hasMatches: true, matchCount: 2 })], (m) =>
      m === 'PATCH' ? boom() : undefined,
    )
    await byText('Archive deck')!.click()
    await flushPromises()
    expect(alertText()).toContain(SERVER_TEXT)
    expect(alertText()).not.toContain('boom')
  })

  it('shows the fixed server text when deleting fails', async () => {
    await setup('/decks?edit=1', [deck('1')], (m) => (m === 'DELETE' ? boom() : undefined))
    await byText('Delete deck', form())!.click()
    await byText('Delete deck', document.querySelector('[role="alertdialog"]')!)!.click()
    await flushPromises()
    expect(alertText()).toContain(SERVER_TEXT)
    expect(alertText()).not.toContain('boom')
  })
})

describe('deck sheet: edit', () => {
  it('locks the format of a deck with matches and archives it, with Undo', async () => {
    const used = deck('1', { hasMatches: true, matchCount: 14, version: 7 })
    let archived = false
    const { wrapper, fetch } = await setup('/decks?edit=1', [], (m, p, body) => {
      if (m === 'PATCH') {
        archived = (body as { archived: boolean }).archived
        return json(
          200,
          saved({ ...used, version: 8, archivedAt: archived ? '2026-12-04T00:00:00Z' : null }),
        )
      }
      if (m === 'GET' && p === '/decks')
        return json(200, {
          decks: [
            {
              ...used,
              version: archived ? 8 : 7,
              archivedAt: archived ? '2026-12-04T00:00:00Z' : null,
            },
          ],
        })
      return undefined
    })
    expect(document.querySelector('#deck-sheet-title')?.textContent).toBe('Edit deck')
    expect(wrapper.find('[role="radiogroup"]').exists()).toBe(false)
    expect(wrapper.text()).toContain(
      "Locked: this deck has 14 matches. A deck's format can't change after its first match.",
    )
    expect(byText('Delete deck', form())).toBeUndefined()
    expect(wrapper.text()).toContain('Renaming changes this deck')

    await byText('Archive deck')!.click()
    await flushPromises()
    const patch = fetch.mock.calls.find(([, i]) => i?.method === 'PATCH')!
    expect(JSON.parse(patch[1]!.body as string)).toEqual({ archived: true, version: 7 })
    expect(sheet()).toBeNull()
    expect(wrapper.text()).toContain('Deck 1 archived')
    expect(wrapper.text()).toContain(
      "It won't show when you log a match. Its 14 matches stay in results.",
    )
    expect(document.activeElement?.id).toBe('h-own')

    await byText('Undo')!.click()
    await flushPromises()
    const undo = fetch.mock.calls.filter(([, i]) => i?.method === 'PATCH')[1]!
    expect(JSON.parse(undo[1]!.body as string)).toEqual({ archived: false, version: 8 })
    expect(wrapper.text()).not.toContain('Deck 1 archived')
  })

  it('confirms a delete with Cancel focused, and falls back to Archive if the deck now has matches', async () => {
    const { wrapper } = await setup('/decks?edit=1', [deck('1')], (m) =>
      m === 'DELETE'
        ? apiError(409, 'in_use', { id: [{ code: 'deck_has_matches', message: 'Has matches' }] })
        : m === 'PATCH'
          ? json(200, saved(deck('1', { hasMatches: true, archivedAt: '2026-12-04T00:00:00Z' })))
          : undefined,
    )
    await byText('Delete deck', form())!.click()
    await flushPromises()
    const confirm = document.querySelector(
      '[role="alertdialog"][aria-labelledby="deck-delete-title"]',
    )!
    expect(confirm.hasAttribute('open')).toBe(true)
    expect(confirm.textContent).toContain('Delete “Deck 1”?')
    expect(document.activeElement?.textContent?.trim()).toBe('Cancel')

    await byText('Delete deck', confirm)!.click()
    await flushPromises()
    expect(wrapper.text()).toContain("This deck has matches now, so it can't be deleted.")
    expect(document.activeElement?.textContent?.trim()).toBe('Archive deck')

    // The list said no matches, so the notice can't give a count.
    await byText('Archive deck')!.click()
    await flushPromises()
    expect(wrapper.text()).toContain(
      "It won't show when you log a match. Its matches stay in results.",
    )
  })

  it('deletes a deck with no matches and says so', async () => {
    let gone = false
    const { wrapper } = await setup('/decks?edit=1', [], (m, p) => {
      if (m === 'DELETE') return ((gone = true), new Response(null, { status: 204 }))
      if (p === '/decks') return json(200, { decks: gone ? [] : [deck('1')] })
      return undefined
    })
    await byText('Delete deck', form())!.click()
    const confirm = document.querySelector('[aria-labelledby="deck-delete-title"]')!
    await byText('Delete deck', confirm)!.click()
    await flushPromises()
    expect(sheet()).toBeNull()
    expect(wrapper.text()).toContain('Deck 1 deleted')
  })

  it('stops a stale edit and reloads the latest version', async () => {
    let fresh = false
    const { wrapper } = await setup('/decks?edit=1', [], (m, p) => {
      if (m === 'PATCH') return apiError(409, 'stale_edit')
      if (p === '/decks')
        return json(200, {
          decks: [fresh ? deck('1', { name: 'Renamed', version: 4 }) : deck('1')],
        })
      return undefined
    })
    await wrapper.get('#deck-name').setValue('Mine')
    await wrapper.get('form.dk-form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('This deck changed somewhere else')
    expect(document.activeElement?.textContent?.trim()).toBe('Reload latest version')
    expect(wrapper.get('.dk-fields').attributes('inert')).toBeDefined()

    fresh = true
    await byText('Reload latest version')!.click()
    await flushPromises()
    expect((wrapper.get('#deck-name').element as HTMLInputElement).value).toBe('Renamed')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('asks before discarding changes, and closes a clean sheet straight back to its row', async () => {
    const { wrapper, router } = await setup('/decks?edit=1', [deck('1')])
    await wrapper.get('#deck-name').setValue('Changed')
    await wrapper.get('[aria-label="Close"]').trigger('click')
    await flushPromises()
    const discard = document.querySelector('[aria-labelledby="deck-discard-title"]')!
    expect(discard.hasAttribute('open')).toBe(true)
    expect(discard.textContent).toContain("Your changes to “Deck 1” haven't been saved.")
    expect(document.activeElement?.textContent?.trim()).toBe('Keep editing')

    await byText('Keep editing')!.click()
    await flushPromises()
    expect(discard.hasAttribute('open')).toBe(false)
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Close')
    expect((wrapper.get('#deck-name').element as HTMLInputElement).value).toBe('Changed')

    await wrapper.get('#deck-name').setValue('Deck 1')
    await wrapper.get('[aria-label="Close"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({})
    expect(sheet()).toBeNull()
    expect(document.activeElement?.getAttribute('data-deck-id')).toBe('1')
  })

  it.each([
    ['no decks', [], '[aria-labelledby="h-own"]'],
    ['an active deck', [deck('1')], '.dk-head'],
  ])('returns focus to New deck when closed unsaved, with %s (#632)', async (_, list, place) => {
    const { wrapper } = await setup('/decks?new=1', list)
    await wrapper.get('[aria-label="Close"]').trigger('click')
    await flushPromises()
    expect(sheet()).toBeNull()
    expect(document.activeElement?.textContent?.trim()).toBe('New deck')
    expect(document.activeElement?.closest(place)).not.toBeNull()
  })

  it('says "1 match" for a deck with one match, singular in the archive notice too', async () => {
    const one = deck('1', { hasMatches: true, matchCount: 1 })
    const { wrapper } = await setup('/decks?edit=1', [one], (m) =>
      m === 'PATCH' ? json(200, saved({ ...one, archivedAt: '2026-12-04T00:00:00Z' })) : undefined,
    )
    expect(wrapper.text()).toContain('Locked: this deck has 1 match.')
    await byText('Archive deck')!.click()
    await flushPromises()
    expect(wrapper.text()).toContain('Its 1 match stays in results.')
  })

  it('lets a deck with no matches change format, clearing the archetype, and saves it', async () => {
    const edited = deck('1', {
      format: 'modern',
      archetype: { id: 'm1', displayName: 'Boros Energy' },
      version: 4,
    })
    const { wrapper, fetch } = await setup('/decks?edit=1', [deck('1')], (m) =>
      m === 'PATCH' ? json(200, saved(edited)) : undefined,
    )
    const radios = () => wrapper.findAll('[role="radio"]')
    expect(radios()[2]!.attributes('aria-checked')).toBe('true')
    expect(wrapper.text()).not.toContain('Locked')
    await radios()[0]!.trigger('click')
    await flushPromises()
    expect(wrapper.find('[aria-label="Clear archetype"]').exists()).toBe(false)
    await chooseArchetype(wrapper, 'bor', 'Boros Energy')
    await wrapper.get('form.dk-form').trigger('submit')
    await flushPromises()
    const patch = fetch.mock.calls.find(([, i]) => i?.method === 'PATCH')!
    expect(JSON.parse(patch[1]!.body as string)).toEqual({
      name: 'Deck 1',
      format: 'modern',
      archetypeId: 'm1',
      version: 3,
    })
    expect(wrapper.text()).toContain('Changes saved: Deck 1')
  })
})

describe('deck sheet: closing', () => {
  it('lets Esc close the archetype list without closing the sheet', async () => {
    const { wrapper } = await setup('/decks?edit=1', [deck('1')])
    await wrapper.get('[aria-label="Clear archetype"]').trigger('click')
    await flushPromises()
    const input = wrapper.get('#deck-arch-input')
    await input.trigger('focus')
    expect(input.attributes('aria-expanded')).toBe('true')
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    input.element.dispatchEvent(esc)
    await flushPromises()
    expect(esc.defaultPrevented).toBe(true)
    expect(input.attributes('aria-expanded')).toBe('false')
    expect(sheet()?.hasAttribute('open')).toBe(true)
  })

  it('treats a native close (a second Esc) as a close request', async () => {
    await setup('/decks?edit=1', [deck('1')])
    const name = document.querySelector<HTMLInputElement>('#deck-name')!
    name.value = 'Changed'
    name.dispatchEvent(new Event('input'))
    sheet()!.close()
    sheet()!.dispatchEvent(new Event('close'))
    await flushPromises()
    expect(sheet()?.hasAttribute('open')).toBe(true)
    expect(
      document.querySelector('[aria-labelledby="deck-discard-title"]')?.hasAttribute('open'),
    ).toBe(true)
  })

  it('ignores Close while a changed deck is saving, without asking to discard', async () => {
    let finish: (response: Response) => void = () => {}
    const { wrapper } = await setup('/decks?edit=1', [deck('1')], (m) =>
      m === 'PATCH' ? new Promise((resolve) => (finish = resolve)) : undefined,
    )
    await wrapper.get('#deck-name').setValue('Changed')
    await wrapper.get('form.dk-form').trigger('submit')
    await wrapper.get('[aria-label="Close"]').trigger('click')
    await flushPromises()
    expect(sheet()?.hasAttribute('open')).toBe(true)
    expect(
      document.querySelector('[aria-labelledby="deck-discard-title"]')?.hasAttribute('open'),
    ).toBe(false)
    finish(json(200, saved(deck('1', { name: 'Changed' }))))
    await flushPromises()
    expect(sheet()).toBeNull()
  })

  it('closes without asking after a stale edit, which left nothing to save', async () => {
    const { wrapper } = await setup('/decks?edit=1', [deck('1')], (m) =>
      m === 'PATCH' ? apiError(409, 'stale_edit') : undefined,
    )
    await wrapper.get('#deck-name').setValue('Mine')
    await wrapper.get('form.dk-form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('This deck changed somewhere else')
    await wrapper.get('[aria-label="Close"]').trigger('click')
    await flushPromises()
    expect(sheet()).toBeNull()
  })

  it('goes Back without asking after a stale edit', async () => {
    const { wrapper, router } = await setup('/results', [deck('1')], (m) =>
      m === 'PATCH' ? apiError(409, 'stale_edit') : undefined,
    )
    await router.push(teamRoute('/decks?edit=1'))
    await flushPromises()
    await wrapper.get('#deck-name').setValue('Mine')
    await wrapper.get('form.dk-form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('This deck changed somewhere else')
    router.back()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe(teamRoute('/results')))
  })

  it('asks before Back throws away unsaved changes', async () => {
    const { wrapper, router } = await setup('/decks', [deck('1')])
    await router.push(teamRoute('/decks?edit=1'))
    await flushPromises()
    await wrapper.get('#deck-name').setValue('Changed')
    router.back()
    await flushPromises()
    await new Promise((r) => setTimeout(r, 0))
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ edit: '1' })
    expect(
      document.querySelector('[aria-labelledby="deck-discard-title"]')?.hasAttribute('open'),
    ).toBe(true)
    await byText('Discard changes')!.click()
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({})
    expect(sheet()).toBeNull()
  })

  it('explains a link to a deck that can no longer be edited', async () => {
    const { wrapper, router } = await setup('/decks?edit=gone', [deck('1')])
    await flushPromises()
    expect(sheet()).toBeNull()
    expect(router.currentRoute.value.query).toEqual({})
    expect(wrapper.text()).toContain("That deck can't be edited")
  })

  it('moves focus to Try again when saving fails from the keyboard', async () => {
    const { wrapper } = await setup('/decks?edit=1', [deck('1')], (m) =>
      m === 'PATCH' ? new Response('<html>', { status: 502 }) : undefined,
    )
    const name = wrapper.get('#deck-name')
    await name.setValue('Renamed')
    ;(name.element as HTMLInputElement).focus()
    await wrapper.get('form.dk-form').trigger('submit')
    await flushPromises()
    expect(document.activeElement?.textContent?.trim()).toBe('Try again')
  })
})

describe('deck sheet: a save whose answer was lost (#568)', () => {
  const alertText = () => document.querySelector('[role="alert"]')?.textContent ?? ''
  const nameValue = () => document.querySelector<HTMLInputElement>('#deck-name')?.value

  /**
   * A create whose first answer is lost; `saves` says whether the server made the deck. The list
   * can't be read while `state.offline`. Deck d2 is archived; `state.hold` can delay an answer.
   */
  async function lostCreate(saves: boolean, offline = false, answer?: () => Response) {
    const list = [deck('d2', { archivedAt: '2026-12-01T00:00:00Z' })]
    const state = {
      offline: false,
      hold: undefined as ((method: string) => Promise<void> | undefined) | undefined,
    }
    let lose = true
    const page = await setup('/decks?new=1', list, (m, path) => {
      if (path.startsWith('/archetypes')) return undefined
      const held = state.hold?.(m)
      if (m === 'GET') {
        if (state.offline) throw new TypeError('offline')
        const now = json(200, { decks: list })
        return held?.then(() => now)
      }
      if (m === 'PATCH') {
        list[0] = deck('d2')
        const done = json(200, saved(list[0]))
        return held ? held.then(() => done) : done
      }
      if (m !== 'POST') return undefined
      const made = deck('d9', { name: 'Mono-Red' })
      if (!lose || saves) list.push(made)
      if (!lose) return json(201, saved(made))
      lose = false
      state.offline = offline
      if (answer) return answer()
      throw new TypeError('Failed to fetch')
    })
    const fill = async () => {
      await page.wrapper.get('#deck-name').setValue('Mono-Red')
      byText('Pioneer')!.click()
      await flushPromises()
      await chooseArchetype(page.wrapper, 'rak', 'Rakdos Midrange')
    }
    const discard = async () => {
      await page.wrapper.get('[aria-label="Close"]').trigger('click')
      await flushPromises()
      byText('Discard changes')!.click()
      await flushPromises()
      expect(sheet()).toBeNull()
    }
    const reopen = async () => {
      await page.router.push(teamRoute('/decks?new=1'))
      await flushPromises()
      await fill()
    }
    /** Closes the failed sheet, unarchives the other deck, then fills in the same deck again. */
    const startOver = async () => {
      await discard()
      await page.wrapper.get('button.mt-disclosure').trigger('click')
      await page.wrapper.get('[aria-label="Unarchive Deck d2"]').trigger('click')
      await flushPromises()
      await reopen()
    }
    await fill()
    const submit = async () => {
      await page.wrapper.get('form.dk-form').trigger('submit')
      await flushPromises()
    }
    await submit()
    expect(alertText()).toContain(
      `Your entry is still here. ${answer ? SERVER_TEXT : CONNECTION_TEXT}`,
    )
    expect(nameValue()).toBe('Mono-Red')
    expect(byText('Try again')).toBeTruthy()
    const posts = () => page.calls().filter((c) => c === 'POST /decks').length
    return { ...page, state, list, submit, posts, discard, reopen, startOver }
  }
  const DUPLICATE = 'You already have a deck called “Mono-Red”. Choose another name.'

  it('sends no second create when the deck was saved, and names the duplicate', async () => {
    const { submit, posts } = await lostCreate(true)
    await submit()
    expect(posts()).toBe(1)
    expect(form().textContent).toContain(DUPLICATE)
    expect(document.activeElement?.id).toBe('deck-name')
  })

  it('keeps focus on New deck when a late list moves it to the header (#632)', async () => {
    const list: TeamDeck[] = []
    let release: (() => void) | undefined
    const { wrapper } = await setup('/decks?new=1', list, (m, path) => {
      if (m === 'POST') {
        list.push(deck('d9', { name: 'Mono-Red' }))
        throw new TypeError('Failed to fetch')
      }
      if (path !== '/decks' || !list.length) return undefined
      return new Promise((r) => (release = () => r(json(200, { decks: list }))))
    })
    await wrapper.get('#deck-name').setValue('Mono-Red')
    byText('Pioneer')!.click()
    await flushPromises()
    await chooseArchetype(wrapper, 'rak', 'Rakdos Midrange')
    await wrapper.get('form.dk-form').trigger('submit')
    await flushPromises()
    await wrapper.get('[aria-label="Close"]').trigger('click')
    await flushPromises()
    byText('Discard changes')!.click()
    await flushPromises()
    expect(document.activeElement?.closest('[aria-labelledby="h-own"]')).not.toBeNull()

    release!()
    await flushPromises()
    expect(wrapper.text()).toContain('Mono-Red')
    expect(document.activeElement?.textContent?.trim()).toBe('New deck')
    expect(document.activeElement?.closest('.dk-head')).not.toBeNull()
  })

  it('sends no second create when the deck was saved but the answer was unreadable', async () => {
    const badGateway = () => new Response('<h1>Bad gateway</h1>', { status: 502 })
    const { submit, posts } = await lostCreate(true, false, badGateway)
    await submit()
    expect(posts()).toBe(1)
    expect(form().textContent).toContain(DUPLICATE)
  })

  it('says why the list check failed, not why the first save did', async () => {
    const badGateway = () => new Response('<h1>Bad gateway</h1>', { status: 502 })
    const { submit, posts, state } = await lostCreate(false, false, badGateway)
    state.offline = true
    await submit()
    expect(posts()).toBe(1)
    expect(alertText()).toContain(CONNECTION_TEXT)
  })

  it('still checks the list first after another write succeeds without a refresh', async () => {
    const { submit, posts, state, startOver } = await lostCreate(true, true)
    await startOver()
    await submit()
    expect(posts()).toBe(1)
    expect(alertText()).toContain(CONNECTION_TEXT)

    state.offline = false
    await submit()
    expect(posts()).toBe(1)
    expect(form().textContent).toContain(DUPLICATE)
  })

  /** A retry whose list check is replaced by the refresh after an unarchive, which may fail. */
  async function replacedCheck(refreshFails: boolean) {
    const page = await lostCreate(false)
    const release: Record<string, () => void> = {}
    // Hold the unarchive and the list check, but not the refresh that follows the unarchive.
    page.state.hold = (m) =>
      release[m] ? undefined : new Promise<void>((resolve) => (release[m] = resolve))
    await page.startOver()
    await page.submit()
    expect(page.posts()).toBe(1)
    page.state.offline = refreshFails
    release.PATCH!()
    await flushPromises()
    release.GET!()
    await flushPromises()
    return page
  }

  it('sends no create when the refresh that replaced the list check fails', async () => {
    const { posts } = await replacedCheck(true)
    expect(posts()).toBe(1)
    expect(alertText()).toContain(CONNECTION_TEXT)
    expect(nameValue()).toBe('Mono-Red')
  })

  it('creates the deck when another write replaces the list check with its own refresh', async () => {
    const { posts, wrapper } = await replacedCheck(false)
    expect(posts()).toBe(2)
    expect(sheet()).toBeNull()
    expect(wrapper.text()).toContain('Deck created: Mono-Red')
  })

  it('creates the deck on Try again when it was not saved', async () => {
    const { submit, posts, wrapper } = await lostCreate(false)
    await submit()
    expect(posts()).toBe(2)
    expect(sheet()).toBeNull()
    expect(wrapper.text()).toContain('Deck created: Mono-Red')
  })

  it('sends the same key when the sheet was closed and the same deck entered again', async () => {
    const { submit, discard, reopen, fetch, wrapper } = await lostCreate(false)
    await discard()
    await reopen()
    await submit()
    const keys = fetch.mock.calls
      .filter(([, i]) => i?.method === 'POST')
      .map(([, i]) => JSON.parse(i!.body as string).idempotencyKey)
    expect(keys).toEqual([expect.any(String), keys[0]])
    expect(wrapper.text()).toContain('Deck created: Mono-Red')
  })

  it('sends nothing until the list shows whether the deck was saved', async () => {
    const { submit, posts, state } = await lostCreate(true, true)
    await submit()
    expect(posts()).toBe(1)
    expect(alertText()).toContain(CONNECTION_TEXT)
    expect(nameValue()).toBe('Mono-Red')
    expect(byText('Try again')).toBeTruthy()

    state.offline = false
    await submit()
    expect(posts()).toBe(1)
    expect(form().textContent).toContain(DUPLICATE)
    expect(document.activeElement?.id).toBe('deck-name')
  })

  it('looks again before each retry, for a deck the server saved late', async () => {
    const { submit, posts, list } = await lostCreate(false)
    list.push(deck('d9', { name: 'Mono-Red' })) // after the refresh that followed the lost answer
    await submit()
    expect(posts()).toBe(1)
    expect(form().textContent).toContain(DUPLICATE)
  })

  it('drops the archived notice when Undo saved without an answer', async () => {
    const used = { hasMatches: true, matchCount: 2 }
    const list = [deck('d1', used)]
    const { wrapper } = await setup('/decks?edit=d1', list, (m, _path, body) => {
      if (m !== 'PATCH') return undefined
      const { archived } = body as { archived: boolean }
      list[0] = deck('d1', { ...used, archivedAt: archived ? '2026-12-01T00:00:00Z' : null })
      if (archived) return json(200, saved(list[0]))
      throw new TypeError('Failed to fetch')
    })
    byText('Archive deck')!.click()
    await flushPromises()
    expect(wrapper.text()).toContain('Deck d1 archived')
    byText('Undo')!.focus()
    byText('Undo')!.click()
    await flushPromises()
    expect(wrapper.text()).not.toContain('Deck d1 archived')
    expect(document.activeElement?.id).toBe('h-own')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('drops a deleted deck from the list behind the sheet, which can be closed', async () => {
    const list = [deck('d1'), deck('d2')]
    const { wrapper } = await setup('/decks?edit=d1', list, (m) => {
      if (m !== 'DELETE') return undefined
      list.shift()
      throw new TypeError('Failed to fetch')
    })
    byText('Delete deck')!.click()
    await flushPromises()
    byText('Delete deck', document.querySelector('[role="alertdialog"]')!)!.click()
    await flushPromises()
    expect(alertText()).toContain(CONNECTION_TEXT)
    expect(sheet()?.hasAttribute('open')).toBe(true)
    await wrapper.get('[aria-label="Close"]').trigger('click')
    await flushPromises()
    expect(sheet()).toBeNull()
    expect(wrapper.find('[data-deck-id="d1"]').exists()).toBe(false)
    expect(wrapper.find('[data-deck-id="d2"]').exists()).toBe(true)
  })
})

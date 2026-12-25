// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import {
  ARCHETYPE_MERGE_FORMAT_MISMATCH,
  ARCHETYPE_MERGE_SELF,
  ARCHETYPE_MERGE_TARGET_ALIAS,
  ARCHETYPE_NAME_TAKEN,
  type AdminArchetype,
} from '../../../shared/contracts/archetypes'
import type { Role } from '../../../shared/contracts/bootstrap'
import App from '../../../src/App.vue'
import { createAppRouter } from '../../../src/router'
import { installSessionGuards } from '../../../src/router/guards'
import { readySession, API_PREFIX, teamRoute } from './session-fixture'
import { buildBootstrap } from '../../builders/bootstrap'

const uid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
const row = (n: number, name: string, over: Partial<AdminArchetype> = {}): AdminArchetype => ({
  id: uid(n),
  format: 'pioneer',
  displayName: name,
  deckCount: n,
  matchCount: n * 2,
  aliases: [],
  ...over,
})
const PHOENIX = row(8, 'Izzet Phoenix', { matchCount: 41 })
const TYPO = row(1, 'Izzet Pheonix', { matchCount: 3 })
const RAKDOS = row(6, 'Rakdos Midrange')
const LIST = [PHOENIX, RAKDOS, TYPO]
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const refusal = (field: string, code: string) =>
  json(422, {
    error: {
      code: 'validation_failed',
      message: 'x',
      requestId: 'r',
      fieldErrors: { [field]: [{ code, message: 'x' }] },
    },
  })
const asArchetype = (a: AdminArchetype, canonicalId = a.id) => ({
  id: a.id,
  format: a.format,
  displayName: a.displayName,
  canonicalId,
})

type Answer = (method: string, path: string, body: unknown) => Response | undefined

async function mountPage(
  role: Role,
  answer: Answer = () => undefined,
  at = '/admin/archetypes?format=pioneer',
) {
  const boot = buildBootstrap({ viewer: { role } })
  await readySession(boot)
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const path = url.replace(API_PREFIX, '')
    const res = answer(method, path, init?.body ? JSON.parse(String(init.body)) : undefined)
    if (res) return res
    if (path.startsWith('/archetypes?')) return json(200, { archetypes: LIST })
    if (path === '/bootstrap') return json(200, boot)
    throw new Error(`unexpected ${method} ${path}`)
  })
  vi.stubGlobal('fetch', fetch)
  const router = createAppRouter(createMemoryHistory())
  installSessionGuards(router)
  await router.push(teamRoute(at))
  await router.isReady()
  const wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body })
  await flushPromises()
  const calls = () =>
    fetch.mock.calls.map(([u, i]) => `${i?.method ?? 'GET'} ${String(u).replace(API_PREFIX, '')}`)
  return Object.assign(wrapper, { fetch, calls, router })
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
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

const byText = (text: string, root: ParentNode = document) =>
  [...root.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent?.trim() === text,
  )
const byLabel = (label: string) =>
  document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
const sheet = () => document.querySelector<HTMLDialogElement>('dialog')!
const rows = () =>
  [...document.querySelectorAll('tbody th[scope="row"]')].map((th) => th.textContent?.trim())
async function click(el: HTMLElement | undefined) {
  el!.click()
  await flushPromises()
}
async function type(input: HTMLInputElement, value: string) {
  input.value = value
  input.dispatchEvent(new Event('input'))
  await flushPromises()
}
/** Opens Merge on a row and picks the target from the combobox. */
async function pickTarget(source: string, target: string) {
  await click(byLabel(`Merge ${source} into another archetype`))
  const input = sheet().querySelector<HTMLInputElement>('[role="combobox"]')!
  expect(document.activeElement).toBe(input)
  input.dispatchEvent(new Event('focus'))
  await flushPromises()
  const option = [...sheet().querySelectorAll<HTMLElement>('[role="option"]')].find(
    (o) => o.textContent?.trim() === target,
  )!
  option.dispatchEvent(new MouseEvent('mousedown'))
  await flushPromises()
}

describe('admin archetypes page', () => {
  it.each(['member', 'team_sharer'] as const)(
    'shows a %s the no-access screen and sends no admin request',
    async (role) => {
      const page = await mountPage(role)
      expect(page.text()).toContain('Only admins can manage archetypes')
      expect(page.find('a.mt-button--primary').text()).toBe('Back to logging')
      expect(page.calls().filter((c) => c.includes('/archetypes'))).toEqual([])
    },
  )

  it('lists the format from the URL with counts and merged aliases', async () => {
    const merged = row(2, 'Lotus Field Combo', {
      aliases: [{ id: uid(9), displayName: 'Lotus Combo' }],
    })
    const page = await mountPage('admin', (m, p) =>
      p.startsWith('/archetypes?') ? json(200, { archetypes: [PHOENIX, merged] }) : undefined,
    )
    expect(page.calls()).toContain('GET /archetypes?format=pioneer&view=admin')
    expect(page.find('caption').text()).toContain('Pioneer archetypes')
    expect(page.find('[role="radio"][aria-checked="true"]').text()).toBe('Pioneer')
    expect(rows()).toEqual(['Izzet Phoenix', 'Lotus Field ComboAlso reported for: Lotus Combo'])
    expect(page.find('tbody td').text()).toBe('8 decks41 matches')
    expect(byLabel('Rename Izzet Phoenix')).toBeTruthy()
    expect(byLabel('Merge Izzet Phoenix into another archetype')).toBeTruthy()
  })

  it('switches format from the radio group, by click and by arrow key', async () => {
    const page = await mountPage('admin')
    await click(byText('Modern'))
    expect(page.router.currentRoute.value.query.format).toBe('modern')
    expect(page.calls()).toContain('GET /archetypes?format=modern&view=admin')
    const group = page.find('[role="radiogroup"]')
    await group.trigger('keydown', { key: 'ArrowRight' })
    await flushPromises()
    expect(page.router.currentRoute.value.query.format).toBe('standard')
    expect(document.activeElement?.textContent?.trim()).toBe('Standard')
  })

  it('shows loading, then the empty state for a format with no archetypes', async () => {
    let answer: (r: Response) => void = () => {}
    const page = await mountPage('admin')
    page.fetch.mockImplementationOnce(() => new Promise<Response>((resolve) => (answer = resolve)))
    await click(byText('Standard'))
    expect(page.find('[aria-busy="true"]').text()).toContain('Loading archetypes')
    answer(json(200, { archetypes: [] }))
    await flushPromises()
    expect(page.text()).toContain('No Standard archetypes yet')
    expect(page.text()).toContain('They appear here when members create them while logging.')
  })

  it('shows the load error and retries', async () => {
    let fail = true
    const page = await mountPage('admin', (_m, p) =>
      p.startsWith('/archetypes?') && fail
        ? json(503, { error: { code: 'internal', message: 'x', requestId: 'r' } })
        : undefined,
    )
    expect(page.get('[role="alert"]').text()).toContain("Couldn't load archetypes")
    fail = false
    await click(byText('Try again'))
    expect(rows()).toHaveLength(3)
  })

  it('renames with PATCH { displayName }, refreshes, and returns focus to Rename', async () => {
    let renamed = false
    const page = await mountPage('admin', (m, p, body) => {
      if (m === 'PATCH') {
        expect(p).toBe(`/archetypes/${TYPO.id}`)
        expect(body).toEqual({ displayName: 'Izzet Tempo' })
        renamed = true
        return json(200, { archetype: { ...asArchetype(TYPO), displayName: 'Izzet Tempo' } })
      }
      if (p.startsWith('/archetypes?') && renamed)
        return json(200, { archetypes: [PHOENIX, RAKDOS, { ...TYPO, displayName: 'Izzet Tempo' }] })
    })
    const trigger = byLabel('Rename Izzet Pheonix')
    await click(trigger)
    expect(sheet().open).toBe(true)
    expect(sheet().querySelector('h2')!.textContent).toBe('Rename “Izzet Pheonix”')
    const input = sheet().querySelector<HTMLInputElement>('#aa-rename')!
    expect(document.activeElement).toBe(input)
    await type(input, '  Izzet Tempo ')
    await click(byText('Save name', sheet()))
    expect(sheet().open).toBe(false)
    expect(rows()).toContain('Izzet Tempo')
    expect(document.activeElement).toBe(byLabel('Rename Izzet Tempo'))
    expect(page.calls().filter((c) => c.startsWith('PATCH'))).toHaveLength(1)
  })

  it('refuses an empty name without a request', async () => {
    const page = await mountPage('admin')
    await click(byLabel('Rename Izzet Pheonix'))
    await type(sheet().querySelector<HTMLInputElement>('#aa-rename')!, '   ')
    await click(byText('Save name', sheet()))
    expect(sheet().textContent).toContain('Enter a name of up to 60 characters.')
    expect(page.calls().filter((c) => c.startsWith('PATCH'))).toEqual([])
  })

  it('closes without a request when the name is unchanged', async () => {
    const page = await mountPage('admin')
    await click(byLabel('Rename Izzet Pheonix'))
    await click(byText('Save name', sheet()))
    expect(sheet().open).toBe(false)
    expect(page.calls().filter((c) => c.startsWith('PATCH'))).toEqual([])
  })

  it('explains a duplicate name and offers Merge instead with that target chosen', async () => {
    await mountPage('admin', (m) =>
      m === 'PATCH' ? refusal('displayName', ARCHETYPE_NAME_TAKEN) : undefined,
    )
    await click(byLabel('Rename Izzet Pheonix'))
    const input = sheet().querySelector<HTMLInputElement>('#aa-rename')!
    await type(input, 'izzet  phoenix')
    await click(byText('Save name', sheet()))
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(sheet().textContent).toContain(
      'Pioneer already has an archetype called “Izzet Phoenix”. Merge them instead.',
    )
    await click(byText('Merge instead', sheet()))
    expect(sheet().querySelector('h2')!.textContent).toBe('Merge “Izzet Pheonix”')
    expect(sheet().querySelector('.mt-selection__text')!.textContent).toBe('Izzet Phoenix')
    expect(document.activeElement).toBe(byLabel('Clear merge target'))
    await click(byText('Cancel', sheet()))
    expect(document.activeElement).toBe(byLabel('Rename Izzet Pheonix'))
  })

  it('points Merge instead at the canonical archetype when the name clashes with a merged alias', async () => {
    const merged = { ...PHOENIX, aliases: [{ id: TYPO.id, displayName: TYPO.displayName }] }
    await mountPage('admin', (m, p) => {
      if (m === 'PATCH') return refusal('displayName', ARCHETYPE_NAME_TAKEN)
      if (p.startsWith('/archetypes?')) return json(200, { archetypes: [merged, RAKDOS] })
    })
    await click(byLabel('Rename Rakdos Midrange'))
    await type(sheet().querySelector<HTMLInputElement>('#aa-rename')!, 'izzet pheonix')
    await click(byText('Save name', sheet()))
    expect(sheet().textContent).toContain(
      'Pioneer already has an archetype called “Izzet Phoenix”. Merge them instead.',
    )
    await click(byText('Merge instead', sheet()))
    expect(sheet().querySelector('.mt-selection__text')!.textContent).toBe('Izzet Phoenix')
  })

  it('starts Merge instead in Merge into when the out-of-date list has no such name', async () => {
    await mountPage('admin', (m) =>
      m === 'PATCH' ? refusal('displayName', ARCHETYPE_NAME_TAKEN) : undefined,
    )
    await click(byLabel('Rename Izzet Pheonix'))
    await type(sheet().querySelector<HTMLInputElement>('#aa-rename')!, 'Added Elsewhere')
    await click(byText('Save name', sheet()))
    await click(byText('Merge instead', sheet()))
    const mergeInto = sheet().querySelector<HTMLInputElement>('[role="combobox"]')!
    expect(mergeInto.labels![0]!.textContent).toContain('Merge into')
    expect(document.activeElement).toBe(mergeInto)
  })

  it('explains a name refusal the page has no message for as a name problem', async () => {
    await mountPage('admin', (m) =>
      m === 'PATCH' ? refusal('displayName', 'too_long') : undefined,
    )
    await click(byLabel('Rename Izzet Pheonix'))
    await type(sheet().querySelector<HTMLInputElement>('#aa-rename')!, 'Izzet Tempo')
    await click(byText('Save name', sheet()))
    expect(sheet().textContent).toContain('Enter a name of up to 60 characters.')
  })

  it('offers only the other archetypes of this format, previews, merges, and refreshes', async () => {
    let merged = false
    const page = await mountPage('admin', (m, p, body) => {
      if (m === 'POST') {
        expect(p).toBe(`/archetypes/${TYPO.id}/merge`)
        expect(body).toEqual({ targetId: PHOENIX.id })
        merged = true
        return json(200, { target: asArchetype(PHOENIX), merged: [asArchetype(TYPO, PHOENIX.id)] })
      }
      if (p.startsWith('/archetypes?') && merged) {
        const target = { ...PHOENIX, aliases: [{ id: TYPO.id, displayName: TYPO.displayName }] }
        return json(200, { archetypes: [target, RAKDOS] })
      }
    })
    await click(byLabel('Merge Izzet Pheonix into another archetype'))
    expect(sheet().textContent).toContain(
      "Only Pioneer archetypes are listed. Archetypes in different formats can't be merged.",
    )
    sheet().querySelector('[role="combobox"]')!.dispatchEvent(new Event('focus'))
    await flushPromises()
    const offered = [...sheet().querySelectorAll('[role="option"]')].map((o) =>
      o.textContent?.trim(),
    )
    expect(offered).toEqual(['Izzet Phoenix', 'Rakdos Midrange'])
    expect(byText('Merge archetypes', sheet())).toBeUndefined()

    await pickTarget('Izzet Pheonix', 'Izzet Phoenix')
    expect(sheet().textContent).toContain(
      '“Izzet Pheonix” (1 deck, 3 matches) will be reported as “Izzet Phoenix” (8 decks, 41 matches → 9 decks, 44 matches).',
    )
    expect(sheet().textContent).toContain('History is kept')
    await click(byText('Merge archetypes', sheet()))
    expect(sheet().open).toBe(false)
    expect(page.get('[role="status"] .mt-alert--success').text()).toContain(
      'Merged into Izzet Phoenix',
    )
    expect(rows()).toEqual(['Izzet PhoenixAlso reported for: Izzet Pheonix', 'Rakdos Midrange'])
    expect(document.activeElement).toBe(page.get('h1').element)
  })

  it.each([
    [
      ARCHETYPE_MERGE_FORMAT_MISMATCH,
      'You can only merge archetypes in the same format (Pioneer).',
    ],
    [ARCHETYPE_MERGE_SELF, "An archetype can't be merged into itself."],
    [ARCHETYPE_MERGE_TARGET_ALIAS, '“Izzet Phoenix” is already merged into another archetype.'],
    ['other', "Couldn't merge these archetypes. Reload the page, then try again."],
  ])('shows the %s refusal and changes nothing', async (code, message) => {
    const page = await mountPage('admin', (m) =>
      m === 'POST' ? refusal('targetId', code) : undefined,
    )
    await pickTarget('Izzet Pheonix', 'Izzet Phoenix')
    await click(byText('Merge archetypes', sheet()))
    expect(sheet().open).toBe(true)
    expect(sheet().querySelector('.mt-error, [id$="-error"]')!.textContent).toContain(message)
    expect(rows()).toHaveLength(3)
    expect(page.calls().filter((c) => c.startsWith('GET /archetypes'))).toHaveLength(1)
  })

  it('sends one merge for rapid clicks and returns focus to the trigger on Cancel', async () => {
    let answer: (r: Response) => void = () => {}
    const page = await mountPage('admin')
    await pickTarget('Izzet Pheonix', 'Izzet Phoenix')
    page.fetch.mockImplementationOnce(() => new Promise<Response>((resolve) => (answer = resolve)))
    const button = byText('Merge archetypes', sheet())!
    button.click()
    button.click()
    await flushPromises()
    expect(page.fetch.mock.calls.filter(([, i]) => i?.method === 'POST')).toHaveLength(1)
    answer(refusal('targetId', ARCHETYPE_MERGE_SELF))
    await flushPromises()
    await click(byText('Cancel', sheet()))
    expect(sheet().open).toBe(false)
    expect(document.activeElement).toBe(byLabel('Merge Izzet Pheonix into another archetype'))
  })
})

describe('admin archetypes page: after a write', () => {
  it('keeps the list when the refresh after a merge fails, says so, and retries', async () => {
    let merged = false
    let refreshFails = true
    const page = await mountPage('admin', (m, p) => {
      if (m === 'POST') {
        merged = true
        return json(200, { target: asArchetype(PHOENIX), merged: [asArchetype(TYPO, PHOENIX.id)] })
      }
      if (p.startsWith('/archetypes?format=pioneer') && merged)
        return refreshFails
          ? json(503, { error: { code: 'internal', message: 'x', requestId: 'r' } })
          : json(200, {
              archetypes: [
                { ...PHOENIX, aliases: [{ id: TYPO.id, displayName: TYPO.displayName }] },
              ],
            })
    })
    await pickTarget('Izzet Pheonix', 'Izzet Phoenix')
    await click(byText('Merge archetypes', sheet()))
    expect(page.text()).toContain('Merged into Izzet Phoenix')
    expect(page.text()).not.toContain("Couldn't load archetypes")
    expect(page.text()).toContain("Couldn't refresh the list")
    expect(rows()).toHaveLength(3)
    refreshFails = false
    await click(byText('Try again'))
    expect(page.text()).not.toContain("Couldn't refresh the list")
    expect(rows()).toEqual(['Izzet PhoenixAlso reported for: Izzet Pheonix'])
  })

  it('sends the old name after a rename saved but the list could not refresh', async () => {
    let offline = false
    const w = await mountPage('admin', (m, path) => {
      if (m === 'PATCH') {
        offline = true
        return json(200, { archetype: asArchetype({ ...TYPO, displayName: 'Izzet Tempo' }) })
      }
      if (offline && path.startsWith('/archetypes?')) throw new TypeError('Failed to fetch')
      return undefined
    })
    for (const name of ['Izzet Tempo', 'Izzet Pheonix']) {
      await click(byLabel('Rename Izzet Pheonix'))
      await type(sheet().querySelector<HTMLInputElement>('#aa-rename')!, name)
      await click(byText('Save name', sheet()))
    }
    expect(w.calls().filter((c) => c.startsWith('PATCH'))).toHaveLength(2)
  })

  it('drops the merge notice on a format switch', async () => {
    const page = await mountPage('admin', (m) =>
      m === 'POST'
        ? json(200, { target: asArchetype(PHOENIX), merged: [asArchetype(TYPO, PHOENIX.id)] })
        : undefined,
    )
    await pickTarget('Izzet Pheonix', 'Izzet Phoenix')
    await click(byText('Merge archetypes', sheet()))
    expect(page.text()).toContain('Merged into Izzet Phoenix')
    await click(byText('Modern'))
    expect(page.text()).not.toContain('Merged into')
  })
})

describe('admin archetypes page: a rename that saved but whose answer was lost (#573)', () => {
  /** Renames TYPO to "Izzet Tempo"; the server saves it, but the answer never arrives. */
  async function lostRename(offline: boolean) {
    let list = LIST
    const state = { offline: false }
    let lose = true
    const w = await mountPage('admin', (m, path, body) => {
      if (path.startsWith('/archetypes?')) {
        if (state.offline) throw new TypeError('Failed to fetch')
        return json(200, { archetypes: list })
      }
      if (m !== 'PATCH') return undefined
      const saved = { ...TYPO, ...(body as { displayName: string }) }
      list = [PHOENIX, RAKDOS, saved]
      if (!lose) return json(200, { archetype: asArchetype(saved) })
      lose = false
      state.offline = offline
      throw new TypeError('Failed to fetch')
    })
    await click(byLabel('Rename Izzet Pheonix'))
    await rename('Izzet Tempo')
    expect(sheet().hasAttribute('open')).toBe(true)
    expect(input().value).toBe('Izzet Tempo')
    expect(sheet().textContent).toContain("Couldn't save the name.")
    const patches = () => w.calls().filter((c) => c.startsWith('PATCH')).length
    return { state, patches }
  }
  const input = () => sheet().querySelector<HTMLInputElement>('#aa-rename')!
  async function rename(name: string) {
    await type(input(), name)
    await click(byText('Save name', sheet()))
  }

  it('shows the new name behind the open dialog, and sends the old name if it is typed again', async () => {
    const { patches } = await lostRename(false)
    expect(rows()).toContain('Izzet Tempo')
    await rename('Izzet Pheonix')
    expect(patches()).toBe(2)
    expect(sheet().hasAttribute('open')).toBe(false)
    expect(rows()).toContain('Izzet Pheonix')
  })

  it('sends the name the outdated list shows, after the refresh failed too', async () => {
    const { state, patches } = await lostRename(true)
    expect(rows()).toContain('Izzet Pheonix')
    await click(sheet().querySelector<HTMLElement>('[aria-label="Close"]')!)
    state.offline = false
    await click(byLabel('Rename Izzet Pheonix'))
    await rename('Izzet Pheonix')
    expect(patches()).toBe(2)
  })
})

describe('admin archetypes page: a merge that saved but whose answer was lost (#573)', () => {
  /** Merges TYPO into PHOENIX; the server saves it, but the answer never arrives. */
  async function lostMerge() {
    let list = LIST
    let release = () => {}
    const w = await mountPage('admin', (m, path) => {
      if (path.startsWith('/archetypes?')) return json(200, { archetypes: list })
      if (m !== 'POST') return undefined
      list = [{ ...PHOENIX, aliases: [{ id: TYPO.id, displayName: TYPO.displayName }] }, RAKDOS]
      throw new TypeError('Failed to fetch')
    })
    const answer = w.fetch.getMockImplementation()!
    w.fetch.mockImplementation(async (url, init) => {
      if (list !== LIST) await new Promise<void>((resolve) => (release = resolve))
      return answer(url, init)
    })
    await pickTarget('Izzet Pheonix', 'Izzet Phoenix')
    byText('Merge archetypes', sheet())!.focus()
    await click(byText('Merge archetypes', sheet()))
    expect(sheet().textContent).toContain("Couldn't merge.")
    return async () => {
      release()
      await flushPromises()
    }
  }

  it('drops the merged row behind the dialog, which stays open and can be closed', async () => {
    const refresh = await lostMerge()
    await refresh()
    expect(rows()).toHaveLength(2)
    expect(sheet().hasAttribute('open')).toBe(true)
    expect(document.activeElement).toBe(byText('Merge archetypes', sheet()))
    expect(sheet().textContent).toContain('will be reported as “Izzet Phoenix”')
    expect(sheet().textContent).toContain("Couldn't merge.")
    await click(byText('Cancel', sheet()))
    expect(sheet().hasAttribute('open')).toBe(false)
    expect(document.activeElement?.textContent).toBe('Archetypes')
  })

  it('moves focus to the heading when the refresh removes the focused row', async () => {
    const refresh = await lostMerge()
    await click(byText('Cancel', sheet()))
    expect(document.activeElement).toBe(byLabel('Merge Izzet Pheonix into another archetype'))
    await refresh()
    expect(rows()).toHaveLength(2)
    expect(document.activeElement?.textContent).toBe('Archetypes')
  })
})

describe('admin archetypes page: trying a merge again after a lost answer (#580)', () => {
  const alias = { id: TYPO.id, displayName: TYPO.displayName }
  const MERGED = [{ ...PHOENIX, aliases: [alias] }, RAKDOS]
  /** The chosen target has an alias too, but not this one. */
  const ELSEWHERE = [
    { ...PHOENIX, aliases: [{ id: uid(9), displayName: 'UR Phoenix' }] },
    { ...RAKDOS, aliases: [alias] },
  ]

  /** Merges TYPO into PHOENIX and loses the answer; `after` is the server's list from then on. */
  async function lostMerge(after: AdminArchetype[], refresh: 'loads' | 'fails' = 'loads') {
    const server = { list: LIST, offline: false }
    let first = true
    const w = await mountPage('admin', (m, path) => {
      if (path.startsWith('/archetypes?')) {
        if (server.offline) throw new TypeError('Failed to fetch')
        return json(200, { archetypes: server.list })
      }
      if (m !== 'POST') return undefined
      if (first) {
        first = false
        server.list = after
        server.offline = refresh === 'fails'
        throw new TypeError('Failed to fetch')
      }
      if (!server.list.some((a) => a.id === TYPO.id)) {
        return json(404, { error: { code: 'not_found', message: 'x', requestId: 'r' } })
      }
      server.list = MERGED
      return json(200, { target: asArchetype(PHOENIX), merged: [asArchetype(TYPO, PHOENIX.id)] })
    })
    await pickTarget('Izzet Pheonix', 'Izzet Phoenix')
    const mergeAgain = () => click(byText('Merge archetypes', sheet()))
    await mergeAgain()
    expect(sheet().textContent).toContain("Couldn't merge.")
    expect(w.text()).not.toContain('Merged into')
    const posts = () => w.calls().filter((c) => c.startsWith('POST')).length
    return { w, server, mergeAgain, posts }
  }

  it.each(['loads', 'fails'] as const)(
    'ends as the usual success when it had saved and the first refresh %s',
    async (refresh) => {
      const { w, server, mergeAgain } = await lostMerge(MERGED, refresh)
      expect(rows()).toHaveLength(refresh === 'fails' ? 3 : 2)
      server.offline = false
      await mergeAgain()
      expect(sheet().hasAttribute('open')).toBe(false)
      expect(w.text()).toContain('Merged into Izzet Phoenix')
      expect(w.text()).not.toContain("Couldn't")
      expect(rows()).toHaveLength(2)
      expect(document.activeElement?.textContent).toBe('Archetypes')
    },
  )

  it.each([
    ['it was merged into another archetype', ELSEWHERE, 'fails', false],
    ['the list cannot be checked', MERGED, 'fails', true],
    ['the list cannot be checked again', MERGED, 'loads', true],
  ] as const)('still fails when %s', async (_, after, refresh, offline) => {
    const { w, server, mergeAgain } = await lostMerge(after, refresh)
    server.offline = offline
    await mergeAgain()
    expect(sheet().hasAttribute('open')).toBe(true)
    expect(sheet().textContent).toContain("Couldn't merge.")
    expect(w.text()).not.toContain('Merged into')
  })

  it('drops the missing row when a merge is refused because the archetype is gone (#611)', async () => {
    const { w, server, mergeAgain } = await lostMerge(ELSEWHERE, 'fails')
    expect(rows()).toContain('Izzet Pheonix') // the outdated list
    server.offline = false
    await mergeAgain()
    expect(sheet().textContent).toContain("Couldn't merge.")
    expect(w.text()).not.toContain('Merged into')
    expect(rows()).toHaveLength(2)
    expect(rows()).not.toContain('Izzet Pheonix')
  })

  it('sends it again when it had not saved', async () => {
    const { w, mergeAgain, posts } = await lostMerge(LIST)
    await mergeAgain()
    expect(posts()).toBe(2)
    expect(sheet().hasAttribute('open')).toBe(false)
    expect(w.text()).toContain('Merged into Izzet Phoenix')
  })
})

describe('admin archetypes page: the format changes under an open dialog (#581)', () => {
  const MURKTIDE = row(2, 'Murktide', { format: 'modern' })
  const TEMPO = row(3, 'Izzet Tempo', { format: 'modern' })

  /** Pioneer and Modern lists, with every write held until `answer` is called. */
  async function setup() {
    const w = await mountPage('admin', (m, path) =>
      m === 'GET' && path.includes('format=modern')
        ? json(200, { archetypes: [MURKTIDE, TEMPO] })
        : undefined,
    )
    const reads = w.fetch.getMockImplementation()!
    let release!: (r: Response) => void
    w.fetch.mockImplementation((url, init) =>
      (init?.method ?? 'GET') === 'GET'
        ? reads(url, init)
        : new Promise<Response>((resolve) => (release = resolve)),
    )
    const goTo = async (format: string) => {
      await w.router.push({ query: { format } }) // as Back does, without a click on the page
      await flushPromises()
      expect(rows()).toEqual(
        format === 'modern' ? ['Murktide', 'Izzet Tempo'] : LIST.map((a) => a.displayName),
      )
    }
    const answer = async (r: Response) => {
      release(r)
      await flushPromises()
    }
    return { w, goTo, answer }
  }
  const isOpen = () => sheet().hasAttribute('open')
  const merged = () =>
    json(200, { target: asArchetype(PHOENIX), merged: [asArchetype(TYPO, PHOENIX.id)] })
  const options = async () => {
    sheet().querySelector('[role="combobox"]')!.dispatchEvent(new Event('focus'))
    await flushPromises()
    return sheet().querySelectorAll('[role="option"]').length
  }

  it.each(['Rename Izzet Pheonix', 'Merge Izzet Pheonix into another archetype'])(
    'closes an idle dialog and focuses the heading: %s',
    async (button) => {
      const { goTo } = await setup()
      await click(byLabel(button))
      expect(isOpen()).toBe(true)
      await goTo('modern')
      expect(isOpen()).toBe(false)
      expect(document.activeElement?.textContent).toBe('Archetypes')
    },
  )

  it('keeps a merge that is saving, then closes it with no notice under the other format', async () => {
    const { w, goTo, answer } = await setup()
    await pickTarget('Izzet Pheonix', 'Izzet Phoenix')
    await click(byText('Merge archetypes', sheet()))
    await goTo('modern')
    expect(isOpen()).toBe(true)
    await answer(merged())
    expect(isOpen()).toBe(false)
    expect(w.text()).not.toContain('Merged into')
    expect(document.activeElement?.textContent).toBe('Archetypes')
  })

  it('shows the failure of a merge that was saving, and only its own format', async () => {
    const { goTo, answer } = await setup()
    await pickTarget('Izzet Pheonix', 'Izzet Phoenix')
    await click(byText('Merge archetypes', sheet()))
    await goTo('modern')
    await answer(refusal('targetId', ARCHETYPE_MERGE_FORMAT_MISMATCH))
    expect(isOpen()).toBe(true)
    expect(sheet().textContent).toContain('in the same format (Pioneer).')
    expect(sheet().textContent).toContain('Only Pioneer archetypes are listed.')
    await click(sheet().querySelector<HTMLElement>('[aria-label="Clear merge target"]')!)
    expect(await options()).toBe(0)
    await type(sheet().querySelector<HTMLInputElement>('[role="combobox"]')!, 'zzz')
    expect(sheet().textContent).not.toContain('No Pioneer archetype matches') // it has Modern's list
    await goTo('pioneer') // an idle dialog again, so this closes it
    expect(isOpen()).toBe(false)
  })

  it.each([
    ['had saved', true],
    ['was merged elsewhere', false],
  ])('checks the merge’s own format when a try after Back says it %s', async (_, saved) => {
    const alias = { id: TYPO.id, displayName: TYPO.displayName }
    const [phoenix, rakdos] = [PHOENIX, RAKDOS].map((a) =>
      (a === PHOENIX) === saved ? { ...a, aliases: [alias] } : a,
    )
    const { w, goTo, answer } = await setup()
    await pickTarget('Izzet Pheonix', 'Izzet Phoenix')
    await click(byText('Merge archetypes', sheet()))
    await goTo('modern')
    await answer(new Response('<html>', { status: 502 })) // saved, but the answer is unreadable
    expect(sheet().textContent).toContain("Couldn't merge.")

    const reads = w.fetch.getMockImplementation()!
    w.fetch.mockImplementation((url, init) =>
      url.includes('format=pioneer')
        ? Promise.resolve(json(200, { archetypes: [phoenix, rakdos] }))
        : reads(url, init),
    )
    await click(byText('Merge archetypes', sheet()))
    await answer(json(404, { error: { code: 'not_found', message: 'x', requestId: 'r' } }))
    expect(isOpen()).toBe(!saved)
    expect(w.text()).not.toContain('Merged into')
    expect(rows()).toEqual(['Murktide', 'Izzet Tempo'])
  })

  it('never offers the other format’s archetype for a duplicate name', async () => {
    const { goTo, answer } = await setup()
    await click(byLabel('Rename Izzet Pheonix'))
    await type(sheet().querySelector<HTMLInputElement>('#aa-rename')!, 'izzet tempo')
    await click(byText('Save name', sheet()))
    await goTo('modern')
    await answer(refusal('displayName', ARCHETYPE_NAME_TAKEN))
    expect(isOpen()).toBe(true)
    expect(sheet().textContent).toContain('Pioneer already has an archetype called “izzet tempo”.')
    expect(sheet().textContent).not.toContain('Merge')
  })

  it('leaves focus alone when no dialog is open', async () => {
    const { goTo } = await setup()
    const nav = document.querySelector<HTMLElement>('nav a')!
    nav.focus()
    await goTo('modern')
    expect(document.activeElement).toBe(nav)
  })
})

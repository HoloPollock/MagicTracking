// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import type { BootstrapResponse, Role } from '../../../shared/contracts/bootstrap'
import { SEASON_OVERLAP, TIME_ZONE_UNKNOWN, type Season } from '../../../shared/contracts/seasons'
import App from '../../../src/App.vue'
import { CONNECTION_TEXT, RATE_LIMITED_TEXT, SERVER_TEXT } from '../../../src/lib/errorText'
import { createAppRouter } from '../../../src/router'
import { installSessionGuards } from '../../../src/router/guards'
import { buildBootstrap, type FlagOverrides } from '../../builders/bootstrap'
import { buildSeason, buildSeasonList } from '../../builders/seasons'
import { API_PREFIX, readySession, teamRoute } from './session-fixture'

const uid = (n: number) => `5ea50000-0000-4000-8000-00000000000${n}`
const SUMMER = buildSeason({
  id: uid(2),
  name: 'Summer',
  startsOn: '2027-06-01',
  endsOn: null,
  lastDay: null,
  status: 'upcoming',
})
const SPRING = buildSeason({ id: uid(1) })
const RCQ = buildSeason({
  id: uid(3),
  format: 'pioneer',
  name: 'RCQ season',
  startsOn: '2027-01-18',
  endsOn: null,
  lastDay: null,
})
const FULL = buildSeasonList({ seasons: [SUMMER, SPRING, RCQ] })
const NO_ZONE = buildSeasonList({ timeZone: null })

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const refusal = (field: string, code: string, message = 'server text') =>
  json(422, {
    error: {
      code: 'validation_failed',
      message: 'x',
      requestId: 'r',
      fieldErrors: { [field]: [{ code, message }] },
    },
  })
const unavailable = () =>
  json(503, { error: { code: 'unavailable', message: 'raw', requestId: 'r' } })

type Answer = (call: string, body: unknown) => Response | Promise<Response | undefined> | undefined

async function open(
  answer: Answer = () => undefined,
  {
    role = 'admin',
    flags = { seasons: true },
    capabilities = {},
  }: {
    role?: Role
    flags?: FlagOverrides
    capabilities?: Partial<BootstrapResponse['capabilities']>
  } = {},
) {
  const boot = buildBootstrap({ viewer: { role }, flags, capabilities })
  await readySession(boot)
  const calls: { call: string; body: unknown }[] = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const call = `${init?.method ?? 'GET'} ${url.replace(API_PREFIX, '')}`
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    if (!call.startsWith('GET /teams') && call !== 'GET /bootstrap') calls.push({ call, body })
    return (
      (await answer(call, body)) ??
      (call === 'GET /seasons'
        ? json(200, FULL)
        : call === 'GET /bootstrap'
          ? json(200, boot)
          : unavailable())
    )
  })
  const router = createAppRouter(createMemoryHistory())
  installSessionGuards(router)
  await router.push(teamRoute('/seasons'))
  await router.isReady()
  const wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body })
  unmount = () => wrapper.unmount()
  await vi.dynamicImportSettled()
  await flushPromises()
  const writes = () => calls.filter((c) => !c.call.startsWith('GET'))
  return { wrapper, router, calls, writes }
}
let unmount = () => {}
type Page = Awaited<ReturnType<typeof open>>

const main = () => document.getElementById('main')!
/** An element's text, with a space between its parts as on screen, and plain spaces in dates. */
function text(root: Element | null | undefined) {
  const parts: string[] = []
  const walker = document.createTreeWalker(
    root ?? document.createElement('p'),
    NodeFilter.SHOW_TEXT,
  )
  while (walker.nextNode()) parts.push(walker.currentNode.textContent ?? '')
  return parts.join(' ').replace(/\s+/g, ' ').trim()
}
const button = (name: string, root: ParentNode = main()) =>
  [...root.querySelectorAll('button')].find((b) => text(b) === name)
const dialog = (titleId: string) =>
  document.querySelector<HTMLDialogElement>(`dialog[aria-labelledby="${titleId}"]`)
const sheet = () => dialog('season-sheet-title')
const past = () => dialog('season-confirm-title')!
const discard = () => dialog('season-discard-title')!
const value = (id: string) => document.querySelector<HTMLInputElement>(`#season-${id}`)!.value
const alert = () => text(sheet()!.querySelector('[role="alert"]'))
async function press(name: string, root?: ParentNode) {
  button(name, root)!.click()
  await flushPromises()
}

async function fill(
  { wrapper }: Page,
  fields: { format?: string; name?: string; first?: string; last?: string; zone?: string },
) {
  const { format, ...inputs } = fields
  if (format) await wrapper.get(`.mt-segmented__option[data-value="${format}"]`).trigger('click')
  for (const [id, entry] of Object.entries(inputs)) {
    await wrapper.get(`#season-${id}`).setValue(entry)
  }
}
/** Fills the form and presses the sheet's save button. */
async function submit(page: Page, fields: Parameters<typeof fill>[1] = {}) {
  await fill(page, fields)
  await page.wrapper.get('form.tm-form').trigger('submit')
  await flushPromises()
}
const browserIn = (timeZone: string) =>
  vi
    .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
    .mockReturnValue({ timeZone } as Intl.ResolvedDateTimeFormatOptions)
const MAY = { format: 'modern', name: 'May testing', first: '2027-05-03' }
const MAY_SAVED = buildSeason({
  id: uid(4),
  name: 'May testing',
  startsOn: '2027-05-03',
  endsOn: null,
  lastDay: '2027-05-31',
  status: 'upcoming',
})
const WITH_MAY = buildSeasonList({ seasons: [SUMMER, MAY_SAVED, SPRING, RCQ] })

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})
beforeEach(() => {
  // 15 March 2027, 10 a.m. in Vancouver, as in the mockup.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-03-15T17:00:00Z') })
})
afterEach(() => {
  unmount()
  document.body.innerHTML = ''
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('the seasons flag', () => {
  it('off: the route is the usual "Page not found", with no request for seasons', async () => {
    const { calls, router } = await open(undefined, { flags: {} })
    expect(text(main().querySelector('h1'))).toBe('Page not found')
    expect(router.currentRoute.value.path).toBe(teamRoute('/seasons'))
    expect(document.title).toBe('Page not found · MagicTracking')
    expect(calls).toEqual([])
  })

  it('on: the page opens, titled, with More marked as current', async () => {
    const { wrapper } = await open()
    expect(text(main().querySelector('h1'))).toBe('Seasons')
    expect(document.title).toBe('Seasons · MagicTracking')
    expect(text(wrapper.get('button[aria-controls="more-menu"]').element)).toContain(
      '(current page)',
    )
  })
})

describe('the list', () => {
  const rows = () => [...main().querySelectorAll('section')].map((s) => text(s))

  it("groups by format with the server's status and last day, latest first", async () => {
    await open((call) =>
      call === 'GET /seasons'
        ? json(200, buildSeasonList({ seasons: [RCQ, SPRING, SUMMER] }))
        : undefined,
    )
    expect(rows()).toEqual([
      'Modern Summer Upcoming From 1 Jun 2027 · no last day Edit Delete Spring Running 1 Mar – 30 Apr 2027 Edit Delete',
      'Pioneer RCQ season Running From 18 Jan 2027 · no last day Edit Delete',
      'Timezone America/Vancouver Seasons start and end at midnight in this timezone, for everyone on the team. Change timezone',
    ])
  })

  it("shows a season cut short by the next one with its real last day, whatever the browser's date", async () => {
    vi.setSystemTime(new Date('2030-01-01T00:00:00Z'))
    await open((call) => (call === 'GET /seasons' ? json(200, WITH_MAY) : undefined))
    expect(rows()[0]).toContain('May testing Upcoming 3 May – 31 May 2027')
  })

  it('names each Edit and Delete after its season and format', async () => {
    await open()
    expect(
      [...main().querySelectorAll('li button')].map((b) => b.getAttribute('aria-label')),
    ).toEqual([
      'Edit Summer, Modern',
      'Delete Summer, Modern',
      'Edit Spring, Modern',
      'Delete Spring, Modern',
      'Edit RCQ season, Pioneer',
      'Delete RCQ season, Pioneer',
    ])
  })

  it('shows the controls by the season capability, not the member one', async () => {
    const capabilities = { canManageMembers: true, canManageSeasons: false }
    await open(undefined, { capabilities })
    expect(main().querySelectorAll('button')).toHaveLength(0)
  })

  it.each([
    ['member', FULL, 'Only admins can add or change seasons.'],
    ['team_sharer', NO_ZONE, 'Admins can add them. Until then, results count every match.'],
  ] as const)('a %s sees it with no controls', async (role, list, help) => {
    await open((call) => (call === 'GET /seasons' ? json(200, list) : undefined), { role })
    expect(text(main())).toContain(help)
    expect(main().querySelectorAll('button')).toHaveLength(0)
  })

  it('offers an admin New season when there are none, without the Timezone section', async () => {
    await open((call) => (call === 'GET /seasons' ? json(200, buildSeasonList()) : undefined))
    expect(text(main())).toContain('No seasons yet')
    expect(rows()).toEqual([])
    expect(button('New season')).toBeDefined()
  })

  it('says when it cannot load, and Try again loads it', async () => {
    let up = false
    await open((call) => (call === 'GET /seasons' && !up ? unavailable() : undefined))
    expect(text(main().querySelector('[role="alert"]'))).toBe(
      "Couldn't load seasons Check your connection and try again.",
    )
    up = true
    await press('Try again')
    expect(rows()).toHaveLength(3)
    expect(document.activeElement).toBe(main().querySelector('h1'))
  })
})

describe('adding a season', () => {
  it('opens on Format with nothing chosen, and arrow keys choose', async () => {
    const page = await open()
    await press('New season')
    const radios = [...sheet()!.querySelectorAll('[role="radio"]')]
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false'])
    expect(document.activeElement).toBe(radios[0])
    await page.wrapper.get('[role="radiogroup"]').trigger('keydown', { key: 'ArrowRight' })
    expect(radios[1]!.getAttribute('aria-checked')).toBe('true')
    expect(document.activeElement).toBe(radios[1])
  })

  it('sends the trimmed season, closes, says what it runs, and shows the new list', async () => {
    let saved = false
    const page = await open((call) => {
      if (call === 'POST /seasons') {
        saved = true
        return json(201, MAY_SAVED)
      }
      return saved && call === 'GET /seasons' ? json(200, WITH_MAY) : undefined
    })
    await press('New season')
    await submit(page, { ...MAY, name: '  May testing ' })
    expect(page.writes()).toEqual([
      {
        call: 'POST /seasons',
        body: { format: 'modern', name: 'May testing', startsOn: '2027-05-03', endsOn: null },
      },
    ])
    expect(sheet()).toBeNull()
    expect(text(main().querySelector('.mt-alert--success'))).toBe(
      'May testing added It runs 3 May – 31 May 2027, until Summer starts.',
    )
    expect(text(main().querySelector('ul'))).toContain('May testing')
    expect(document.activeElement).toBe(button('New season'))
  })

  it.each([
    [{ endsOn: null, lastDay: null }, 'It runs from 3 May 2027, with no last day.'],
    [{ endsOn: '2027-05-20', lastDay: '2027-05-20' }, 'It runs 3 May – 20 May 2027.'],
  ])('says how long it runs for %o', async (dates, says) => {
    const page = await open((call) =>
      call === 'POST /seasons' ? json(201, buildSeason({ ...MAY_SAVED, ...dates })) : undefined,
    )
    await press('New season')
    await submit(page, MAY)
    expect(text(main().querySelector('.mt-alert--success'))).toContain(says)
  })

  it('names the next season, not a later one, as the one that ends it', async () => {
    const autumn = buildSeason({ ...SUMMER, id: uid(5), name: 'Autumn', startsOn: '2027-09-01' })
    const page = await open((call) => {
      if (call === 'POST /seasons') return json(201, MAY_SAVED)
      return call === 'GET /seasons'
        ? json(200, buildSeasonList({ seasons: [autumn, SUMMER, SPRING] }))
        : undefined
    })
    await press('New season')
    await submit(page, MAY)
    expect(text(main().querySelector('.mt-alert--success'))).toContain('until Summer starts.')
  })

  it('names only a season of the same format as the one that ends it', async () => {
    const sooner = buildSeason({ ...RCQ, startsOn: '2027-05-20' })
    const page = await open((call) => {
      if (call === 'POST /seasons') return json(201, MAY_SAVED)
      return call === 'GET /seasons'
        ? json(200, buildSeasonList({ seasons: [SUMMER, sooner] }))
        : undefined
    })
    await press('New season')
    await submit(page, MAY)
    expect(text(main().querySelector('.mt-alert--success'))).toContain('until Summer starts.')
  })

  it('drops the last "added" message when New season is opened again', async () => {
    const page = await open((call) => (call === 'POST /seasons' ? json(201, MAY_SAVED) : undefined))
    await press('New season')
    await submit(page, MAY)
    expect(main().querySelector('.mt-alert--success')).not.toBeNull()
    await press('New season')
    expect(main().querySelector('.mt-alert--success')).toBeNull()
  })

  it('says when the list could not refresh after the save, and Try again refreshes it', async () => {
    let state: 'before' | 'down' | 'up' = 'before'
    const page = await open((call) => {
      if (call === 'POST /seasons') {
        state = 'down'
        return json(201, MAY_SAVED)
      }
      if (state === 'down') return unavailable()
      return state === 'up' && call === 'GET /seasons' ? json(200, WITH_MAY) : undefined
    })
    await press('New season')
    await submit(page, MAY)
    expect(text(main())).toContain("Couldn't refresh the list, so it may be out of date.")
    expect(text(main().querySelector('ul'))).toContain('May testing')
    button('Try again')!.focus()
    await press('Try again')
    expect(document.activeElement).toBe(button('Try again'))
    state = 'up'
    await press('Try again')
    expect(text(main())).not.toContain('out of date')
    expect(text(main().querySelector('ul'))).toContain('May testing')
  })

  it('checks every field at once and focuses the first', async () => {
    const page = await open()
    await press('New season')
    await submit(page, { first: '2027-06-01', last: '2027-05-01' })
    expect(alert()).toBe('Check 3 fields Choose a format, name the season and change the last day.')
    expect(text(document.getElementById('season-format-error'))).toBe('Choose a format.')
    expect(text(document.getElementById('season-name-error'))).toBe('Give the season a name.')
    expect(text(document.getElementById('season-last-error'))).toBe(
      'Choose 1 Jun 2027 or later, or leave it empty.',
    )
    expect(document.activeElement).toBe(sheet()!.querySelector('[role="radio"]'))
    expect(page.writes()).toEqual([])
  })

  it.each([
    [{ ...MAY, name: 'x'.repeat(41) }, 'name', 'Use 40 characters or fewer.'],
    [{ ...MAY, first: '' }, 'first', 'Choose the first day.'],
    [{ ...MAY, name: 'May\0' }, 'name', 'Remove the hidden character that can’t be saved.'],
  ])('refuses %o before sending', async (fields, id, message) => {
    const page = await open()
    await press('New season')
    await submit(page, fields)
    expect(text(document.getElementById(`season-${id}-error`))).toBe(message)
    expect(document.activeElement?.id).toBe(`season-${id}`)
    expect(page.writes()).toEqual([])
  })

  it('never reads a half-typed last day as no last day', async () => {
    const page = await open()
    await press('New season')
    const last = document.querySelector<HTMLInputElement>('#season-last')!
    Object.defineProperty(last, 'validity', { value: { badInput: true } })
    await submit(page, MAY)
    expect(text(document.getElementById('season-last-error'))).toBe(
      'Finish the last day, or leave it empty.',
    )
    expect(page.writes()).toEqual([])
  })

  it.each([
    [
      { first: '2027-04-15' },
      'first',
      'Spring already covers this day. It runs 1 Mar – 30 Apr 2027. Choose a day after that, or change Spring first.',
      'Check 1 field Change the first day.',
    ],
    [
      { first: '2027-03-01' },
      'first',
      'Spring already starts on this day. Choose another first day.',
      'Check 1 field Change the first day.',
    ],
    [
      { first: '2027-05-03', last: '2027-06-13' },
      'last',
      'Summer starts on 1 Jun 2027. Choose an earlier last day, or leave it empty.',
      'Check 1 field Change the last day.',
    ],
  ])('names the season that %o overlaps', async (days, id, message, summary) => {
    const page = await open()
    await press('New season')
    await submit(page, { ...MAY, ...days })
    expect(text(document.getElementById(`season-${id}-error`))).toBe(message)
    expect(alert()).toBe(summary)
    expect(document.activeElement?.id).toBe(`season-${id}`)
    expect(page.writes()).toEqual([])
  })

  it('does not count a season in another format as an overlap', async () => {
    const page = await open()
    await press('New season')
    await submit(page, { ...MAY, format: 'standard', first: '2027-04-15' })
    expect(page.writes()).toHaveLength(1)
  })

  it('after a season_overlap reply, reloads the seasons and names the new one', async () => {
    let refused = false
    const page = await open((call) => {
      if (call === 'POST /seasons') {
        refused = true
        return refusal('startsOn', SEASON_OVERLAP)
      }
      const theirs = buildSeason({
        ...MAY_SAVED,
        name: 'Showdown',
        startsOn: '2027-05-01',
        endsOn: '2027-05-09',
        lastDay: '2027-05-09',
      })
      return refused && call === 'GET /seasons'
        ? json(200, buildSeasonList({ seasons: [SUMMER, theirs, SPRING] }))
        : undefined
    })
    await press('New season')
    await submit(page, MAY)
    expect(text(document.getElementById('season-first-error'))).toBe(
      'Showdown already covers this day. It runs 1 May – 9 May 2027. Choose a day after that, or change Showdown first.',
    )
    expect(value('name')).toBe('May testing')
  })

  it('says so without a name when the reloaded seasons show no overlap', async () => {
    const page = await open((call) =>
      call === 'POST /seasons' ? refusal('endsOn', SEASON_OVERLAP) : undefined,
    )
    await press('New season')
    await submit(page, { ...MAY, last: '2027-05-20' })
    expect(text(document.getElementById('season-last-error'))).toBe(
      'These dates overlap another season. Check the dates and try again.',
    )
  })

  it('keeps what was entered after a failed save, and Try again sends it again', async () => {
    let up = false
    const page = await open((call) =>
      call === 'POST /seasons' && up ? json(201, MAY_SAVED) : undefined,
    )
    await press('New season')
    await submit(page, { ...MAY, last: '2027-05-20' })
    expect(alert()).toBe(`Couldn't save the season Your entry is still here. ${SERVER_TEXT}`)
    expect([value('name'), value('first'), value('last')]).toEqual([
      'May testing',
      '2027-05-03',
      '2027-05-20',
    ])
    expect(document.activeElement).toBe(button('Try again', sheet()!))
    up = true
    await submit(page)
    expect(page.writes()).toHaveLength(2)
    expect(sheet()).toBeNull()
  })

  it('treats a save whose answer was lost as saved once the season is in the list', async () => {
    let sent = false
    const page = await open((call) => {
      if (call === 'POST /seasons') {
        sent = true
        throw new TypeError('connection lost')
      }
      return sent && call === 'GET /seasons' ? json(200, WITH_MAY) : undefined
    })
    await press('New season')
    await submit(page, MAY)
    expect(sheet()).toBeNull()
    expect(text(main().querySelector('.mt-alert--success'))).toContain('May testing added')
    expect(page.writes()).toHaveLength(1)
  })

  const LOST = () => {
    throw new TypeError('connection lost')
  }
  const listed = (over: Partial<Season>) =>
    json(200, buildSeasonList({ seasons: [buildSeason({ ...MAY_SAVED, ...over }), SPRING] }))

  it.each([
    ['another format', { format: 'pioneer' as const }],
    ['another name', { name: 'Showdown' }],
    ['another first day', { startsOn: '2027-05-04' }],
    ['another last day', { endsOn: '2027-05-09', lastDay: '2027-05-09' }],
  ])('after a lost answer, never takes a season with %s for its own', async (_name, over) => {
    let sent = false
    const page = await open((call) => {
      if (call === 'POST /seasons') {
        sent = true
        return LOST()
      }
      return sent && call === 'GET /seasons' ? listed(over) : undefined
    })
    await press('New season')
    await submit(page, MAY)
    expect(alert()).toContain("Couldn't save the season")
    expect(main().querySelector('.mt-alert--success')).toBeNull()
  })

  it("refuses a season identical to another admin's, which is not this save", async () => {
    let refused = false
    const page = await open((call) => {
      if (call === 'POST /seasons') {
        refused = true
        return refusal('startsOn', SEASON_OVERLAP)
      }
      return refused && call === 'GET /seasons' ? listed({}) : undefined
    })
    await press('New season')
    await submit(page, MAY)
    expect(text(document.getElementById('season-first-error'))).toBe(
      'May testing already starts on this day. Choose another first day.',
    )
  })

  it('recognises its own season when a lost save lands late and Try again is refused', async () => {
    let tries = 0
    const page = await open((call) => {
      if (call === 'POST /seasons')
        return ++tries === 1 ? LOST() : refusal('startsOn', SEASON_OVERLAP)
      return tries === 2 && call === 'GET /seasons' ? listed({}) : undefined
    })
    await press('New season')
    await submit(page, MAY)
    expect(alert()).toContain("Couldn't save the season")
    await submit(page)
    expect(sheet()).toBeNull()
    expect(text(main().querySelector('.mt-alert--success'))).toContain('May testing added')
  })

  it('keeps the entry when the connection drops and the season is not in the list', async () => {
    const page = await open((call) => {
      if (call === 'POST /seasons') throw new TypeError('connection lost')
      return undefined
    })
    await press('New season')
    await submit(page, MAY)
    expect(alert()).toContain(CONNECTION_TEXT)
    expect(value('name')).toBe('May testing')
  })

  it('while saving, the fields are inert and it cannot close or send twice', async () => {
    let finish: (response: Response) => void = () => {}
    const page = await open((call) =>
      call === 'POST /seasons' ? new Promise((resolve) => (finish = resolve)) : undefined,
    )
    await press('New season')
    await submit(page, MAY)
    expect(sheet()!.querySelector('.ss-fields')!.hasAttribute('inert')).toBe(true)
    expect(document.activeElement).toBe(button('Saving…', sheet()!))
    await submit(page)
    sheet()!.querySelector<HTMLElement>('[aria-label="Close"]')!.click()
    await flushPromises()
    expect(sheet()!.open).toBe(true)
    expect(discard().open).toBe(false)
    expect(page.writes()).toHaveLength(1)
    finish(json(201, MAY_SAVED))
    await flushPromises()
    expect(sheet()).toBeNull()
  })
})

describe('the first season', () => {
  const empty: Answer = (call) => (call === 'GET /seasons' ? json(200, NO_ZONE) : undefined)

  it('asks for the timezone, filled in from the browser, and sends it before the season', async () => {
    browserIn('America/New_York')
    const page = await open((call, body) => {
      if (call === 'PUT /time-zone') return json(200, body)
      if (call === 'POST /seasons') return json(201, MAY_SAVED)
      return empty(call, body)
    })
    await press('New season')
    expect(value('zone')).toBe('America/New_York')
    expect(
      text(document.querySelector<HTMLSelectElement>('#season-zone')!.selectedOptions[0]),
    ).toBe('America/New York')
    await submit(page, { ...MAY, zone: 'America/Vancouver' })
    expect(page.writes().map((w) => w.call)).toEqual(['PUT /time-zone', 'POST /seasons'])
    expect(page.writes()[0]!.body).toEqual({ timeZone: 'America/Vancouver' })
  })

  it('must be chosen when the browser gives none', async () => {
    browserIn('')
    const page = await open(empty)
    await press('New season')
    expect(
      text(document.querySelector<HTMLSelectElement>('#season-zone')!.selectedOptions[0]),
    ).toBe('Choose a timezone')
    await submit(page, MAY)
    expect(text(document.getElementById('season-zone-error'))).toBe('Choose a timezone.')
    expect(alert()).toBe('Check 1 field Choose a timezone.')
    expect(page.writes()).toEqual([])
  })

  it('sends only the season on Try again when the timezone was saved', async () => {
    let up = false
    const page = await open((call, body) => {
      if (call === 'PUT /time-zone') return json(200, body)
      if (call === 'POST /seasons' && up) return json(201, MAY_SAVED)
      return empty(call, body)
    })
    await press('New season')
    await submit(page, { ...MAY, zone: 'America/Vancouver' })
    expect(alert()).toContain("Couldn't save the season")
    expect(document.querySelector('#season-zone')).toBeNull()
    expect(text(document.getElementById('season-first-help'))).toBe(
      'Starts at midnight, America/Vancouver time.',
    )
    up = true
    await submit(page)
    expect(page.writes().map((w) => w.call)).toEqual([
      'PUT /time-zone',
      'POST /seasons',
      'POST /seasons',
    ])
  })

  it('never replaces a timezone another admin set since the page loaded, and checks their seasons', async () => {
    let theirs = false
    const page = await open((call, body) =>
      call === 'GET /seasons' && theirs ? json(200, FULL) : empty(call, body),
    )
    await press('New season')
    theirs = true
    await submit(page, { ...MAY, first: '2027-04-15', zone: 'Europe/London' })
    expect(document.querySelector('#season-zone')).toBeNull()
    expect(text(document.getElementById('season-first-error'))).toContain('Spring already covers')
    await submit(page, { first: '2027-05-03' })
    expect(page.writes().map((w) => w.call)).toEqual(['POST /seasons'])
  })

  it.each([
    ['the server is down', unavailable, SERVER_TEXT],
    [
      'requests are limited',
      () => json(429, { error: { code: 'rate_limited', message: 'raw', requestId: 'r' } }),
      RATE_LIMITED_TEXT,
    ],
    ['the connection drops', () => Promise.reject(new TypeError('offline')), CONNECTION_TEXT],
  ])(
    'sends nothing when %s before the timezone check, then Try again sends both',
    async (_, fail, reason) => {
      let down = false
      const page = await open((call, body) => {
        if (call === 'GET /seasons' && down) return fail()
        if (call === 'PUT /time-zone') return json(200, body)
        if (call === 'POST /seasons') return json(201, MAY_SAVED)
        return empty(call, body)
      })
      await press('New season')
      down = true
      await submit(page, { ...MAY, zone: 'Europe/London' })
      expect(page.writes()).toEqual([])
      expect(alert()).toBe(`Couldn't save the season Your entry is still here. ${reason}`)
      expect([value('name'), value('zone')]).toEqual(['May testing', 'Europe/London'])
      expect(document.activeElement).toBe(button('Try again', sheet()!))
      down = false
      await submit(page)
      expect(page.writes().map((w) => w.call)).toEqual(['PUT /time-zone', 'POST /seasons'])
    },
  )

  describe('when another admin gets there first while the past-date confirmation is open', () => {
    async function confirmAfter(theirs: Response) {
      vi.setSystemTime(new Date('2027-03-15T17:00:00Z'))
      let changed = false
      const page = await open((call, body) => {
        if (call === 'GET /seasons' && changed) return theirs.clone()
        return call === 'POST /seasons' ? json(201, MAY_SAVED) : empty(call, body)
      })
      await press('New season')
      await submit(page, { ...MAY, first: '2027-03-10', zone: 'Asia/Tokyo' })
      changed = true
      await press('Add season', past())
      return page
    }

    it('keeps the timezone they set', async () => {
      const page = await confirmAfter(json(200, buildSeasonList({ seasons: [] })))
      expect(page.writes().map((w) => w.call)).toEqual(['POST /seasons'])
    })

    it('asks again when their season changes what adding does', async () => {
      const winter = { id: uid(5), name: 'Winter', startsOn: '2027-01-04' }
      const page = await confirmAfter(
        json(
          200,
          buildSeasonList({ seasons: [buildSeason({ ...winter, endsOn: null, lastDay: null })] }),
        ),
      )
      expect(page.writes()).toEqual([])
      expect(past().open).toBe(true)
      expect(text(past())).toContain('Winter will end on 9 Mar 2027')
      await press('Add season', past())
      expect(page.writes().map((w) => w.call)).toEqual(['POST /seasons'])
    })
  })

  it('shows a refused timezone on its field and does not send the season', async () => {
    const page = await open((call, body) =>
      call === 'PUT /time-zone'
        ? refusal('timeZone', TIME_ZONE_UNKNOWN, 'Choose a timezone from the list.')
        : empty(call, body),
    )
    await press('New season')
    await submit(page, { ...MAY, zone: 'America/Vancouver' })
    expect(text(document.getElementById('season-zone-error'))).toBe(
      'Choose a timezone from the list.',
    )
    expect(page.writes().map((w) => w.call)).toEqual(['PUT /time-zone'])
  })

  it("checks for a past first day in the chosen timezone, not the browser's", async () => {
    // 15 March in Vancouver, already 16 March in Tokyo.
    vi.setSystemTime(new Date('2027-03-15T17:00:00Z'))
    const page = await open(empty)
    await press('New season')
    await submit(page, { ...MAY, first: '2027-03-15', zone: 'Asia/Tokyo' })
    expect(past().open).toBe(true)
    await press('Go back', past())
    await submit(page, { zone: 'America/Vancouver' })
    expect(past().open).toBe(false)
    expect(page.writes()).toHaveLength(1)
  })
})

describe('a first day in the past', () => {
  const PRO_TOUR = { format: 'pioneer', name: 'Pro Tour prep', first: '2027-03-01' }

  it('asks first, on Go back, and Go back keeps everything', async () => {
    const page = await open()
    await press('New season')
    await submit(page, { ...PRO_TOUR, last: '2027-04-01' })
    expect(past().open).toBe(true)
    expect(text(document.getElementById('season-confirm-text'))).toBe(
      'Pro Tour prep starts on 1 Mar 2027. Pioneer matches logged since then move into it, and RCQ season will end on 28 Feb 2027. Results regroup right away for everyone. No matches are deleted.',
    )
    expect(document.activeElement).toBe(button('Go back', past()))
    await press('Go back', past())
    expect(past().open).toBe(false)
    expect(sheet()!.open).toBe(true)
    expect([value('name'), value('first'), value('last')]).toEqual([
      'Pro Tour prep',
      '2027-03-01',
      '2027-04-01',
    ])
    expect(page.writes()).toEqual([])
  })

  it('Add season sends it, and a failure returns to the form', async () => {
    const page = await open()
    await press('New season')
    await submit(page, PRO_TOUR)
    await press('Add season', past())
    expect(page.writes()).toHaveLength(1)
    expect(past().open).toBe(false)
    expect(alert()).toContain("Couldn't save the season")
    expect(value('name')).toBe('Pro Tour prep')
  })

  it.each([
    [
      'its own last day has passed too, and no season is open before it',
      { format: 'modern', first: '2027-01-04', last: '2027-01-31' },
      'Modern matches logged from then through 31 Jan 2027 move into it.',
    ],
    [
      'the next season cut it short',
      { format: 'modern', first: '2027-01-04' },
      'Modern matches logged from then through 28 Feb 2027 move into it.',
    ],
  ])('names only the matches that move when %s', async (_, days, says) => {
    const page = await open()
    await press('New season')
    await submit(page, { name: 'Winter', ...days })
    expect(text(document.getElementById('season-confirm-text'))).toContain(says)
  })

  it('does not say a season that already ended will end', async () => {
    vi.setSystemTime(new Date('2027-05-20T17:00:00Z'))
    const page = await open()
    await press('New season')
    await submit(page, MAY)
    expect(text(document.getElementById('season-confirm-text'))).toContain(
      'Modern matches logged since then move into it. Results regroup',
    )
  })

  it("works out today in the team's timezone, not the browser's", async () => {
    // 14 March in Vancouver, already 15 March in Tokyo.
    vi.setSystemTime(new Date('2027-03-15T05:00:00Z'))
    browserIn('Asia/Tokyo')
    const page = await open()
    await press('New season')
    await submit(page, { ...PRO_TOUR, first: '2027-03-13' })
    expect(past().open).toBe(true)
    await press('Go back', past())
    await submit(page, { first: '2027-03-14' })
    expect(past().open).toBe(false)
    expect(page.writes()).toHaveLength(1)
  })

  it('names the latest of several earlier seasons as the one that ends', async () => {
    const fall = buildSeason({
      ...RCQ,
      id: uid(5),
      name: 'Fall testing',
      startsOn: '2026-09-01',
      lastDay: '2027-01-17',
      status: 'ended',
    })
    const page = await open((call) =>
      call === 'GET /seasons' ? json(200, buildSeasonList({ seasons: [RCQ, fall] })) : undefined,
    )
    await press('New season')
    await submit(page, PRO_TOUR)
    expect(text(document.getElementById('season-confirm-text'))).toContain(
      'and RCQ season will end on 28 Feb 2027.',
    )
  })

  it('does not ask when it starts today', async () => {
    const page = await open()
    await press('New season')
    await submit(page, { ...PRO_TOUR, first: '2027-03-15' })
    expect(past().open).toBe(false)
    expect(page.writes()).toHaveLength(1)
  })
})

describe('closing the sheet', () => {
  const close = async () => {
    sheet()!.querySelector<HTMLElement>('[aria-label="Close"]')!.click()
    await flushPromises()
  }

  it('closes at once when nothing was entered, back to New season', async () => {
    await open()
    await press('New season')
    await close()
    expect(sheet()).toBeNull()
    expect(document.activeElement).toBe(button('New season'))
  })

  it('asks before losing what was entered', async () => {
    const page = await open()
    await press('New season')
    await fill(page, { name: 'May' })
    await close()
    expect(discard().open).toBe(true)
    await press('Keep editing', discard())
    expect(value('name')).toBe('May')
    await close()
    await press('Discard changes', discard())
    expect(sheet()).toBeNull()
  })

  it('lets the page be left when nothing was entered', async () => {
    const { router } = await open()
    await press('New season')
    await router.push(teamRoute('/decks'))
    expect(router.currentRoute.value.name).toBe('decks')
  })

  it('asks before Back too', async () => {
    const page = await open()
    await press('New season')
    await fill(page, { name: 'May' })
    await page.router.push(teamRoute('/decks'))
    await flushPromises()
    expect(page.router.currentRoute.value.name).toBe('seasons')
    expect(discard().open).toBe(true)
  })

  it("asks before Back to another team's seasons", async () => {
    const page = await open()
    await press('New season')
    await fill(page, { name: 'May' })
    await page.router.push('/t/00000000-0000-4000-8000-0000000000bb/seasons')
    await flushPromises()
    expect(page.router.currentRoute.value.path).toBe(teamRoute('/seasons'))
    expect(discard().open).toBe(true)
  })

  it.each([
    [{ format: 'pioneer' }],
    [{ name: 'May' }],
    [{ first: '2027-05-03' }],
    [{ last: '2027-05-20' }],
    [{ zone: 'Asia/Tokyo' }],
  ])('asks when only %o was entered', async (fields) => {
    browserIn('America/New_York')
    const page = await open((call) => (call === 'GET /seasons' ? json(200, NO_ZONE) : undefined))
    await press('New season')
    await fill(page, fields)
    await close()
    expect(discard().open).toBe(true)
  })
})

const reply = (status: number, code: string, message = 'server text') =>
  json(status, { error: { code, message, requestId: 'r' } })
const GONE = 'We can’t find that season. It may have been deleted.'
const WINTER = buildSeason({
  id: uid(6),
  name: 'Winter',
  startsOn: '2027-01-04',
  endsOn: null,
  lastDay: '2027-02-28',
  status: 'ended',
})
const MODERN = [SUMMER, SPRING, WINTER]
const action = (name: string) => main().querySelector<HTMLElement>(`[aria-label="${name}"]`)!
async function pressAction(name: string) {
  action(name).click()
  await flushPromises()
}
const notice = () => text(main().querySelector('.mt-alert--success'))
const lostAnswer = () => {
  throw new TypeError('connection lost')
}
const gatewayPage = () => new Response('<h1>Bad gateway</h1>', { status: 502 })

/** A server holding `seasons`; `answer` can refuse or lose a write, after it is applied or not. */
function server(
  answer: (call: string, apply: () => void) => Response | undefined = () => undefined,
) {
  let seasons = MODERN
  let timeZone = 'America/Vancouver'
  const respond: Answer = (call, body) => {
    if (call === 'GET /seasons') return json(200, buildSeasonList({ timeZone, seasons }))
    if (call.startsWith('GET')) return undefined
    const id = call.split('/').at(-1)
    const old = seasons.find((s) => s.id === id)
    const sent = body as Partial<Season> & { timeZone: string }
    const edited = old && { ...old, ...sent, version: old.version + 1 }
    if (edited) edited.lastDay = edited.endsOn
    const apply = () => {
      if (call.startsWith('PATCH')) seasons = seasons.map((s) => (s.id === id ? edited! : s))
      if (call.startsWith('DELETE')) seasons = seasons.filter((s) => s.id !== id)
      if (call.startsWith('PUT')) timeZone = sent.timeZone
    }
    const other = answer(call, apply)
    if (other) return other
    if (!call.startsWith('PUT')) {
      if (!old) return reply(404, 'not_found', GONE)
      if ((body as { version: number }).version !== old.version) return reply(409, 'stale_edit')
    }
    apply()
    if (call.startsWith('PATCH')) return json(200, edited)
    return call.startsWith('DELETE') ? new Response(null, { status: 204 }) : json(200, body)
  }
  return {
    respond,
    /** What another admin does meanwhile. */
    set: (next: Season[]) => (seasons = next),
  }
}

/** Applies the first write, then loses its answer and the reload after it. */
function losesFirstWrite(answerSecondWrite: () => Response | undefined = () => undefined): Answer {
  let writes = 0
  let reloadLost = false
  const api = server((_call, apply) => {
    if (++writes > 1) return writes === 2 ? answerSecondWrite() : undefined
    apply()
    reloadLost = true
    return lostAnswer()
  })
  return (call, body) => {
    if (call !== 'GET /seasons' || !reloadLost) return api.respond(call, body)
    reloadLost = false
    return unavailable()
  }
}
/** Once something has been written, the list can't be loaded again. */
function cannotRefresh(respond = server().respond): Answer {
  let down = false
  return (call, body) => {
    if (call === 'GET /seasons' && down) return unavailable()
    down ||= !call.startsWith('GET')
    return respond(call, body)
  }
}

describe('editing a season', () => {
  const EDIT = `PATCH /seasons/${SPRING.id}`
  const confirm = () => dialog('season-confirm-title')!

  it('opens on Name with the season filled in and its format fixed', async () => {
    await open(server().respond)
    await pressAction('Edit Spring, Modern')
    expect(text(document.getElementById('season-sheet-title'))).toBe('Edit season')
    expect(document.activeElement?.id).toBe('season-name')
    expect([value('name'), value('first'), value('last')]).toEqual([
      'Spring',
      '2027-03-01',
      '2027-04-30',
    ])
    expect(sheet()!.querySelector('[role="radio"]')).toBeNull()
    expect(text(sheet()!.querySelector('[role="group"]'))).toBe(
      "Format Modern The format can't change. To move a season to another format, delete it and add a new one.",
    )
    expect(document.querySelector('#season-zone')).toBeNull()
  })

  it('saves a rename straight away, says so, and goes back to Edit', async () => {
    const page = await open(server().respond)
    await pressAction('Edit Spring, Modern')
    await submit(page, { name: ' Spring RCQ ' })
    expect(page.writes()).toEqual([
      {
        call: EDIT,
        body: { name: 'Spring RCQ', startsOn: '2027-03-01', endsOn: '2027-04-30', version: 0 },
      },
    ])
    expect(sheet()).toBeNull()
    expect(notice()).toBe('Spring RCQ saved It runs 1 Mar – 30 Apr 2027.')
    expect(document.activeElement).toBe(action('Edit Spring RCQ, Modern'))
  })

  it('Save with nothing changed just closes', async () => {
    const page = await open(server().respond)
    await pressAction('Edit Spring, Modern')
    await submit(page)
    expect(sheet()).toBeNull()
    expect(page.writes()).toEqual([])
    expect(notice()).toBe('')
  })

  it('answers a refusal that changed nothing at once, without loading the list again', async () => {
    let refused = false
    const api = server(() => {
      refused = true
      return reply(429, 'rate_limited')
    })
    const page = await open((call, body) =>
      call === 'GET /seasons' && refused ? new Promise(() => {}) : api.respond(call, body),
    )
    await pressAction('Edit Spring, Modern')
    await submit(page, { name: 'Spring RCQ' })
    expect(alert()).toContain(RATE_LIMITED_TEXT)
  })

  it('asks before changing a date, on Go back, which keeps everything entered', async () => {
    const page = await open(server().respond)
    await pressAction('Edit Spring, Modern')
    await submit(page, { name: 'Spring RCQ', first: '2027-03-08' })
    expect(text(document.getElementById('season-confirm-title'))).toBe("Change Spring's dates?")
    expect(text(document.getElementById('season-confirm-text'))).toBe(
      'Spring will run 8 Mar – 30 Apr 2027 instead of 1 Mar – 30 Apr 2027. Winter will run through 7 Mar 2027. Results regroup right away for everyone. No matches are deleted.',
    )
    expect(document.activeElement).toBe(button('Go back', confirm()))
    await press('Go back', confirm())
    expect(confirm().open).toBe(false)
    expect([value('name'), value('first')]).toEqual(['Spring RCQ', '2027-03-08'])
    expect(page.writes()).toEqual([])
    await submit(page)
    await press('Change dates', confirm())
    expect(page.writes()).toHaveLength(1)
    expect(notice()).toContain('Spring RCQ saved')
  })

  it.each([{ last: '2027-04-15' }, { last: '' }])(
    'asks when only the last day changes to %o, and sends it',
    async (days) => {
      const page = await open(server().respond)
      await pressAction('Edit Spring, Modern')
      await submit(page, days)
      expect(confirm().open).toBe(true)
      await press('Change dates', confirm())
      expect(page.writes()[0]!.body).toMatchObject({ endsOn: days.last || null })
    },
  )

  it('checks its dates against the other seasons, never itself', async () => {
    const page = await open(server().respond)
    await pressAction('Edit Spring, Modern')
    await submit(page, { first: '2027-06-01', last: '' })
    expect(text(document.getElementById('season-first-error'))).toBe(
      'Summer already starts on this day. Choose another first day.',
    )
    expect(page.writes()).toEqual([])
  })

  it('keeps what was entered after a failed save, and Try again sends it', async () => {
    let up = false
    const page = await open(server(() => (up ? undefined : unavailable())).respond)
    await pressAction('Edit Spring, Modern')
    await submit(page, { first: '2027-03-08' })
    await press('Change dates', confirm())
    expect(alert()).toBe(`Couldn't save the season Your entry is still here. ${SERVER_TEXT}`)
    expect(value('first')).toBe('2027-03-08')
    expect(document.activeElement).toBe(button('Try again', sheet()!))
    up = true
    await submit(page)
    await press('Change dates', confirm())
    expect(notice()).toContain('Spring saved')
  })

  it('names the season an overlap refusal is about, after reloading', async () => {
    const theirs = buildSeason({ ...MAY_SAVED, name: 'Showdown', startsOn: '2027-05-01' })
    const api = server(() => {
      api.set([SUMMER, theirs, SPRING, WINTER])
      return refusal('endsOn', SEASON_OVERLAP)
    })
    const page = await open(api.respond)
    await pressAction('Edit Spring, Modern')
    await submit(page, { last: '2027-05-10' })
    await press('Change dates', confirm())
    expect(text(document.getElementById('season-last-error'))).toBe(
      'Showdown starts on 1 May 2027. Choose an earlier last day, or leave it empty.',
    )
  })

  it.each([
    ['its answer was lost', lostAnswer],
    ['a gateway answered instead', gatewayPage],
    ['an earlier try landed late, so this one is stale', () => reply(409, 'stale_edit')],
  ])('counts as saved when the reloaded season matches and %s', async (_, fail) => {
    const api = server((_call, apply) => {
      apply()
      return fail()
    })
    const page = await open(api.respond)
    await pressAction('Edit Spring, Modern')
    await submit(page, { name: 'Spring RCQ' })
    expect(sheet()).toBeNull()
    expect(notice()).toContain('Spring RCQ saved')
  })

  it('shows the saved season even when the list cannot refresh', async () => {
    const page = await open(cannotRefresh())
    await pressAction('Edit Spring, Modern')
    await submit(page, { name: 'Spring RCQ' })
    expect(notice()).toContain('Spring RCQ saved')
    expect(action('Edit Spring RCQ, Modern')).not.toBeNull()
    expect(text(main())).toContain("Couldn't refresh the list")
  })

  it('says the season changed when the old name goes back after a save whose answer was lost', async () => {
    const page = await open(losesFirstWrite())
    await pressAction('Edit Spring, Modern')
    await submit(page, { name: 'Spring RCQ' })
    expect(alert()).toContain(CONNECTION_TEXT)
    await submit(page, { name: 'Spring' })
    expect(page.writes()).toHaveLength(2)
    expect(alert()).toContain('This season changed somewhere else')
    await press('Reload latest version', sheet()!)
    expect(value('name')).toBe('Spring RCQ')
    await submit(page, { name: 'Spring' })
    expect(notice()).toContain('Spring saved')
  })

  it('still sends the old name after a lost answer and then an ordinary failure', async () => {
    const page = await open(losesFirstWrite(unavailable))
    await pressAction('Edit Spring, Modern')
    await submit(page, { name: 'Spring RCQ' })
    expect(alert()).toContain(CONNECTION_TEXT)
    await submit(page)
    expect(alert()).toContain(SERVER_TEXT)
    await submit(page, { name: 'Spring' })
    expect(page.writes()).toHaveLength(3)
    expect(alert()).toContain('This season changed somewhere else')
  })

  it('never takes the list it already had as proof of a save when the reload fails', async () => {
    const page = await open(cannotRefresh(losesFirstWrite()))
    await pressAction('Edit Spring, Modern')
    await submit(page, { name: 'Spring RCQ' })
    await submit(page, { name: 'Spring' })
    expect(page.writes()).toHaveLength(2)
    expect(notice()).toBe('')
    expect(alert()).toContain('This season changed somewhere else')
  })

  it.each([
    ['name', { name: 'Spring RCQ' }],
    ['first day', { first: '2027-03-08' }],
    ['last day', { last: '2027-04-15' }],
  ])('is not saved when its answer was lost and the %s is still the old one', async (_, fields) => {
    const page = await open(server(lostAnswer).respond)
    await pressAction('Edit Spring, Modern')
    await submit(page, fields)
    if (confirm().open) await press('Change dates', confirm())
    expect(alert()).toContain(CONNECTION_TEXT)
    expect(notice()).toBe('')
  })

  describe('when someone else changed it first', () => {
    async function stale(theirs: Season[], down = () => false) {
      const api = server(() => {
        api.set(theirs)
        return reply(409, 'stale_edit')
      })
      const page = await open((call, body) =>
        call === 'GET /seasons' && down() ? unavailable() : api.respond(call, body),
      )
      await pressAction('Edit Spring, Modern')
      await submit(page, { name: 'Spring RCQ' })
      return page
    }
    const THEIRS = { ...SPRING, name: 'Spring open', version: 1 }

    it('says so, keeps the entry in view, and can only reload', async () => {
      await stale([THEIRS])
      expect(alert()).toBe(
        "This season changed somewhere else It was edited in another tab or by another admin after you opened it. Reload to see the latest version, then make your change again. Your changes here won't be saved. Reload latest version",
      )
      expect(value('name')).toBe('Spring RCQ')
      expect(sheet()!.querySelector('.ss-fields')!.hasAttribute('inert')).toBe(true)
      expect(sheet()!.querySelector('[type="submit"]')).toBeNull()
      expect(document.activeElement).toBe(button('Reload latest version', sheet()!))
    })

    it('Reload opens the latest version, which can then be saved', async () => {
      const page = await stale([THEIRS])
      await press('Reload latest version', sheet()!)
      expect(value('name')).toBe('Spring open')
      expect(document.activeElement?.id).toBe('season-name')
      await submit(page, { name: 'Spring RCQ' })
      expect(page.writes().at(-1)!.body).toMatchObject({ version: 1 })
    })

    it('Reload says when it fails, and when the season has gone meanwhile', async () => {
      let down = false
      await stale([THEIRS], () => down)
      down = true
      await press('Reload latest version', sheet()!)
      expect(alert()).toContain(`Couldn't reload. ${SERVER_TEXT}`)
      down = false
      unmount()
      await stale([])
      await press('Reload latest version', sheet()!)
      expect(alert()).toBe(`Couldn't save the season ${GONE}`)
    })

    it('closes without asking, since nothing here can be saved', async () => {
      await stale([THEIRS])
      sheet()!.querySelector<HTMLElement>('[aria-label="Close"]')!.click()
      await flushPromises()
      expect(sheet()).toBeNull()
    })
  })

  it('says when it is already gone, reloads the list, and closing goes to New season', async () => {
    const api = server(() => {
      api.set([SUMMER, WINTER])
      return reply(404, 'not_found', GONE)
    })
    const page = await open(api.respond)
    await pressAction('Edit Spring, Modern')
    await submit(page, { name: 'Spring RCQ' })
    expect(alert()).toBe(`Couldn't save the season ${GONE}`)
    expect(value('name')).toBe('Spring RCQ')
    expect(sheet()!.querySelector('[type="submit"]')).toBeNull()
    expect(action('Edit Spring, Modern')).toBeNull()
    const closeButton = sheet()!.querySelector<HTMLElement>('[aria-label="Close"]')!
    expect(document.activeElement).toBe(closeButton)
    closeButton.click()
    await flushPromises()
    expect(sheet()).toBeNull()
    expect(document.activeElement).toBe(button('New season'))
  })

  it('asks before losing changes, by name, but not when nothing changed', async () => {
    const page = await open(server().respond)
    const close = async () => {
      sheet()!.querySelector<HTMLElement>('[aria-label="Close"]')!.click()
      await flushPromises()
    }
    await pressAction('Edit Spring, Modern')
    await close()
    expect(sheet()).toBeNull()
    expect(document.activeElement).toBe(action('Edit Spring, Modern'))
    await pressAction('Edit Spring, Modern')
    await fill(page, { last: '' })
    await close()
    expect(text(document.getElementById('season-discard-text'))).toBe(
      "Your changes to Spring haven't been saved.",
    )
  })
})

describe('deleting a season', () => {
  const asked = () => dialog('season-delete-title')
  const problem = () => text(asked()!.querySelector('[role="alert"]'))

  it('always asks, on Cancel, which goes back to Delete', async () => {
    const page = await open(server().respond)
    await pressAction('Delete Spring, Modern')
    expect(text(document.getElementById('season-delete-title'))).toBe('Delete Spring?')
    expect(text(document.getElementById('season-delete-text'))).toBe(
      "Winter has no last day, so it will run through 31 May 2027 and count Spring's matches. Results regroup right away for everyone. Links to Spring will say it no longer exists. No matches are deleted.",
    )
    expect(document.activeElement).toBe(button('Cancel', asked()!))
    await press('Cancel', asked()!)
    expect(asked()).toBeNull()
    expect(page.writes()).toEqual([])
    expect(document.activeElement).toBe(action('Delete Spring, Modern'))
  })

  it('deletes it, says so, and focuses the page title', async () => {
    const page = await open(server().respond)
    await pressAction('Delete Spring, Modern')
    await press('Delete season', asked()!)
    expect(page.writes()).toEqual([{ call: `DELETE /seasons/${SPRING.id}`, body: { version: 0 } }])
    expect(asked()).toBeNull()
    expect(notice()).toBe('Spring deleted Results have regrouped. No matches were deleted.')
    expect(action('Delete Spring, Modern')).toBeNull()
    expect(document.activeElement).toBe(main().querySelector('h1'))
  })

  it('takes it off the list even when the list cannot refresh', async () => {
    await open(cannotRefresh())
    await pressAction('Delete Spring, Modern')
    await press('Delete season', asked()!)
    expect(action('Delete Spring, Modern')).toBeNull()
    expect(text(main())).toContain("Couldn't refresh the list")
  })

  it('stays open after a failure, and can be tried again', async () => {
    let up = false
    await open(server(() => (up ? undefined : unavailable())).respond)
    await pressAction('Delete Spring, Modern')
    await press('Delete season', asked()!)
    expect(problem()).toBe(`Couldn't delete the season ${SERVER_TEXT}`)
    up = true
    await press('Delete season', asked()!)
    expect(notice()).toContain('Spring deleted')
  })

  it.each([
    ['its answer was lost', lostAnswer],
    ['a gateway answered instead', gatewayPage],
  ])('counts as deleted when the season is off the list and %s', async (_, fail) => {
    await open(
      server((_call, apply) => {
        apply()
        return fail()
      }).respond,
    )
    await pressAction('Delete Spring, Modern')
    await press('Delete season', asked()!)
    expect(notice()).toContain('Spring deleted')
  })

  it('counts as deleted when the retry of a delete whose answer was lost finds it gone', async () => {
    await open(losesFirstWrite())
    await pressAction('Delete Spring, Modern')
    await press('Delete season', asked()!)
    expect(problem()).toContain(CONNECTION_TEXT)
    await press('Delete season', asked()!)
    expect(asked()).toBeNull()
    expect(notice()).toContain('Spring deleted')
  })

  it('after a lost answer, a retry that fails says why, and one that finds it gone counts as deleted', async () => {
    await open(losesFirstWrite(unavailable))
    await pressAction('Delete Spring, Modern')
    await press('Delete season', asked()!)
    expect(problem()).toContain(CONNECTION_TEXT)
    await press('Delete season', asked()!)
    expect(notice()).toBe('')
    expect(problem()).toBe(`Couldn't delete the season ${SERVER_TEXT}`)
    await press('Delete season', asked()!)
    expect(asked()).toBeNull()
    expect(notice()).toContain('Spring deleted')
  })

  it('says it is already gone when the failure before that cannot have deleted it', async () => {
    let up = false
    const api = server(() => (up ? undefined : unavailable()))
    await open(api.respond)
    await pressAction('Delete Spring, Modern')
    await press('Delete season', asked()!)
    expect(problem()).toContain(SERVER_TEXT)
    up = true
    api.set([SUMMER, WINTER])
    await press('Delete season', asked()!)
    expect(notice()).toBe('')
    expect(problem()).toBe(`Couldn't delete the season ${GONE}`)
  })

  it('stays open when its answer was lost and the season is still there', async () => {
    await open(server(lostAnswer).respond)
    await pressAction('Delete Spring, Modern')
    await press('Delete season', asked()!)
    expect(problem()).toBe(`Couldn't delete the season ${CONNECTION_TEXT}`)
  })

  it('while deleting, cannot be cancelled or sent twice', async () => {
    let finish: (response: Response) => void = () => {}
    const api = server()
    const page = await open((call, body) =>
      call.startsWith('DELETE')
        ? new Promise((resolve) => (finish = resolve))
        : api.respond(call, body),
    )
    await pressAction('Delete Spring, Modern')
    await press('Delete season', asked()!)
    await press('Deleting…', asked()!)
    await press('Cancel', asked()!)
    expect(asked()!.open).toBe(true)
    expect(page.writes()).toHaveLength(1)
    finish(new Response(null, { status: 204 }))
    await flushPromises()
    expect(asked()).toBeNull()
  })

  it('when it changed first, reloads into the same question about the latest version', async () => {
    let refused = false
    const api = server(() => {
      if (refused) return undefined
      refused = true
      api.set([SUMMER, { ...SPRING, name: 'Spring open', version: 1 }])
      return reply(409, 'stale_edit')
    })
    const page = await open(api.respond)
    await pressAction('Delete Spring, Modern')
    await press('Delete season', asked()!)
    expect(problem()).toContain('This season changed somewhere else')
    expect(button('Delete season', asked()!)).toBeUndefined()
    expect(document.activeElement).toBe(button('Reload latest version', asked()!))
    await press('Reload latest version', asked()!)
    expect(text(document.getElementById('season-delete-title'))).toBe('Delete Spring open?')
    expect(text(document.getElementById('season-delete-text'))).toContain(
      'Its matches will count only when results show all seasons.',
    )
    expect(document.activeElement).toBe(button('Cancel', asked()!))
    await press('Delete season', asked()!)
    expect(page.writes().at(-1)!.body).toEqual({ version: 1 })
    expect(notice()).toContain('Spring open deleted')
  })

  it('says when it changed first and has gone by the reload', async () => {
    const api = server(() => reply(409, 'stale_edit'))
    await open(api.respond)
    await pressAction('Delete Spring, Modern')
    await press('Delete season', asked()!)
    api.set([SUMMER, WINTER])
    await press('Reload latest version', asked()!)
    expect(problem()).toBe(`Couldn't delete the season ${GONE}`)
    expect(button('Delete season', asked()!)).toBeUndefined()
    expect(document.activeElement).toBe(button('Close', asked()!))
  })

  it('says when it is already gone, reloads the list, and can only close', async () => {
    const api = server(() => {
      api.set([SUMMER, WINTER])
      return reply(404, 'not_found', GONE)
    })
    await open(api.respond)
    await pressAction('Delete Spring, Modern')
    await press('Delete season', asked()!)
    expect(problem()).toBe(`Couldn't delete the season ${GONE}`)
    expect(notice()).toBe('')
    expect(action('Delete Spring, Modern')).toBeNull()
    expect(button('Delete season', asked()!)).toBeUndefined()
    expect(document.activeElement).toBe(button('Close', asked()!))
    await press('Close', asked()!)
    expect(document.activeElement).toBe(button('New season'))
  })
})

describe('changing the timezone', () => {
  const zoneSheet = () => dialog('season-timezone-title')
  const confirm = () => dialog('season-zone-confirm-title')!
  const zone = () => document.querySelector<HTMLSelectElement>('#team-zone')!
  const problem = () => text(zoneSheet()?.querySelector('[role="alert"]'))
  async function choose(page: Page, timeZone: string) {
    await page.wrapper.get('#team-zone').setValue(timeZone)
    await page.wrapper.get('form.tm-form').trigger('submit')
    await flushPromises()
  }

  it("opens on the team's timezone, and saving it unchanged just closes", async () => {
    const page = await open(server().respond)
    await press('Change timezone')
    expect(zone().value).toBe('America/Vancouver')
    expect(document.activeElement).toBe(zone())
    await choose(page, 'America/Vancouver')
    expect(zoneSheet()).toBeNull()
    expect(page.calls).toHaveLength(1)
    expect(document.activeElement).toBe(button('Change timezone'))
  })

  it('asks first, on Go back, which keeps the choice; then saves it and says so', async () => {
    const page = await open(server().respond)
    await press('Change timezone')
    await choose(page, 'America/New_York')
    expect(text(document.getElementById('season-zone-confirm-title'))).toBe(
      "Change the team's timezone?",
    )
    expect(text(document.getElementById('season-zone-confirm-text'))).toBe(
      "Every season will start and end at midnight in America/New York instead of America/Vancouver. Matches logged close to midnight on a season's first or last day can move to another season. Results regroup right away for everyone. No matches are deleted.",
    )
    expect(document.activeElement).toBe(button('Go back', confirm()))
    await press('Go back', confirm())
    expect(zone().value).toBe('America/New_York')
    expect(page.writes()).toEqual([])
    await choose(page, 'America/New_York')
    await press('Change timezone', confirm())
    expect(page.writes()).toEqual([
      { call: 'PUT /time-zone', body: { timeZone: 'America/New_York' } },
    ])
    expect(zoneSheet()).toBeNull()
    expect(notice()).toBe(
      'Timezone changed Seasons now start and end at midnight in America/New York.',
    )
    expect(document.activeElement).toBe(button('Change timezone'))
  })

  it('keeps the choice after a failure', async () => {
    const page = await open(server(unavailable).respond)
    await press('Change timezone')
    await choose(page, 'Asia/Tokyo')
    await press('Change timezone', confirm())
    expect(problem()).toBe(`Couldn't change the timezone ${SERVER_TEXT}`)
    expect(zone().value).toBe('Asia/Tokyo')
    expect(document.activeElement).toBe(button('Try again', zoneSheet()!))
  })

  it('shows a refused timezone on its field', async () => {
    const refused = () => refusal('timeZone', TIME_ZONE_UNKNOWN, 'Choose a timezone from the list.')
    const page = await open(server(refused).respond)
    await press('Change timezone')
    await choose(page, 'Asia/Tokyo')
    await press('Change timezone', confirm())
    expect(text(document.getElementById('team-zone-error'))).toBe(
      'Choose a timezone from the list.',
    )
    expect(document.activeElement).toBe(zone())
  })

  it.each([
    ['its answer was lost', lostAnswer],
    ['a gateway answered instead', gatewayPage],
  ])('counts as changed when the reload says so and %s', async (_, fail) => {
    const api = server((_call, apply) => {
      apply()
      return fail()
    })
    const page = await open(api.respond)
    await press('Change timezone')
    await choose(page, 'Asia/Tokyo')
    await press('Change timezone', confirm())
    expect(notice()).toContain('Timezone changed')
    expect(zoneSheet()).toBeNull()
  })

  it('is not changed when its answer was lost and the reload shows the old one', async () => {
    const page = await open(server(lostAnswer).respond)
    await press('Change timezone')
    await choose(page, 'Asia/Tokyo')
    await press('Change timezone', confirm())
    expect(problem()).toBe(`Couldn't change the timezone ${CONNECTION_TEXT}`)
    expect(notice()).toBe('')
  })

  it('shows the new timezone even when the list cannot refresh', async () => {
    const page = await open(cannotRefresh())
    await press('Change timezone')
    await choose(page, 'Asia/Tokyo')
    await press('Change timezone', confirm())
    expect(notice()).toContain('Timezone changed')
    expect(text(main().querySelector('[aria-labelledby="seasons-timezone"]'))).toContain(
      'Asia/Tokyo',
    )
    expect(text(main())).toContain("Couldn't refresh the list")
  })

  it('while saving, cannot close, ask again or send twice', async () => {
    let finish: (response: Response) => void = () => {}
    const api = server()
    const page = await open((call, body) =>
      call.startsWith('PUT')
        ? new Promise((resolve) => (finish = resolve))
        : api.respond(call, body),
    )
    await press('Change timezone')
    await choose(page, 'Asia/Tokyo')
    await press('Change timezone', confirm())
    await page.wrapper.get('form.tm-form').trigger('submit')
    await flushPromises()
    expect(confirm().open).toBe(false)
    zoneSheet()!.querySelector<HTMLElement>('[aria-label="Close"]')!.click()
    await flushPromises()
    expect(zoneSheet()?.open).toBe(true)
    expect(page.writes()).toHaveLength(1)
    finish(json(200, { timeZone: 'Asia/Tokyo' }))
    await flushPromises()
    expect(zoneSheet()).toBeNull()
  })

  describe('when the old timezone goes back after a change whose answer was lost', () => {
    async function putBack(respond: Answer) {
      const page = await open(respond)
      await press('Change timezone')
      await choose(page, 'Asia/Tokyo')
      await press('Change timezone', confirm())
      expect(problem()).toContain(CONNECTION_TEXT)
      zone().focus()
      await choose(page, 'America/Vancouver')
      return page
    }

    it('asks to change it back when the change did save', async () => {
      const page = await putBack(losesFirstWrite())
      expect(confirm()?.open).toBe(true)
      expect(text(document.getElementById('season-zone-confirm-text'))).toContain(
        'in America/Vancouver instead of Asia/Tokyo.',
      )
      await press('Change timezone', confirm())
      expect(page.writes().map((w) => w.body)).toEqual([
        { timeZone: 'Asia/Tokyo' },
        { timeZone: 'America/Vancouver' },
      ])
      expect(notice()).toContain('midnight in America/Vancouver')
    })

    it('still asks when an ordinary failure came in between', async () => {
      const page = await open(losesFirstWrite(unavailable))
      await press('Change timezone')
      for (const failure of [CONNECTION_TEXT, SERVER_TEXT]) {
        await choose(page, 'Asia/Tokyo')
        await press('Change timezone', confirm())
        expect(problem()).toContain(failure)
      }
      await choose(page, 'America/Vancouver')
      expect(confirm()?.open).toBe(true)
      expect(text(document.getElementById('season-zone-confirm-text'))).toContain(
        'in America/Vancouver instead of Asia/Tokyo.',
      )
    })

    it('while the timezone is checked, cannot close or check twice', async () => {
      const api = server(lostAnswer)
      let loads = 0
      let finish = () => {}
      const page = await putBack(async (call, body) => {
        if (call === 'GET /seasons' && ++loads > 2)
          await new Promise<void>((resolve) => (finish = resolve))
        return api.respond(call, body)
      })
      expect(loads).toBe(3)
      await page.wrapper.get('form.tm-form').trigger('submit')
      await flushPromises()
      expect(loads).toBe(3)
      zoneSheet()!.querySelector<HTMLElement>('[aria-label="Close"]')!.click()
      await flushPromises()
      expect(zoneSheet()?.open).toBe(true)
      finish()
      await flushPromises()
      expect(zoneSheet()).toBeNull()
    })

    it('just closes when the change did not save', async () => {
      const page = await putBack(server(lostAnswer).respond)
      expect(zoneSheet()).toBeNull()
      expect(page.writes()).toHaveLength(1)
    })

    it('stays open while the timezone cannot be checked', async () => {
      await putBack(cannotRefresh(server(lostAnswer).respond))
      expect(problem()).toBe(`Couldn't change the timezone ${SERVER_TEXT}`)
      expect(zone().value).toBe('America/Vancouver')
      expect(document.activeElement).toBe(button('Try again', zoneSheet()!))
    })
  })
})

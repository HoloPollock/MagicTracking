// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import App from '../../../src/App.vue'
import { LAST_TEAM_KEY, resetSessionForTests } from '../../../src/composables/useSession'
import { newTeam } from '../../../src/composables/useWelcome'
import { createAppRouter } from '../../../src/router'
import { TEST_TEAM_ID } from './session-fixture'
import { buildTeam, buildTeams } from '../../builders/teams'

const NEW_ID = '00000000-0000-4000-8000-0000000000dd'
const OTHER = '00000000-0000-4000-8000-0000000000bb'
const teams = [
  buildTeam({ teamId: TEST_TEAM_ID }),
  buildTeam({ teamId: OTHER, name: 'Friday Testing', role: 'admin', displayName: 'Mina Torres' }),
]
const json = (status: number, body: unknown) => Response.json(body, { status })
const fail = (status: number, code: string, fieldErrors?: unknown) =>
  json(status, { error: { code, message: 'raw', requestId: 'r1', fieldErrors } })

type Route = (init?: RequestInit) => Response | Promise<Response>
/** Stubs the API by method and path; records what `POST /teams` was sent. */
function api(routes: Record<string, Route>) {
  const sent: unknown[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? 'GET'} ${url.replace('/api/v1', '')}`
      if (key === 'POST /teams') sent.push(JSON.parse(String(init?.body)))
      return routes[key]?.(init) ?? new Response(null, { status: 503 })
    }),
  )
  return sent
}
const teamList = () => json(200, buildTeams({ teams }))

async function mountCreate() {
  const router = createAppRouter(createMemoryHistory())
  await router.push('/teams/new')
  await router.isReady()
  const w = mount(App, { global: { plugins: [router] }, attachTo: document.body })
  await flushPromises()
  return Object.assign(w, { router })
}
async function fill(w: Awaited<ReturnType<typeof mountCreate>>, team: string, name?: string) {
  await w.get('#team-name').setValue(team)
  if (name !== undefined) await w.get('#team-display-name').setValue(name)
  await w.get('form').trigger('submit')
  await flushPromises()
}

beforeEach(() => resetSessionForTests())
afterEach(() => {
  document.body.innerHTML = ''
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('create a team (#456)', () => {
  it('pre-fills your name from the last team you used here', async () => {
    localStorage.setItem(LAST_TEAM_KEY, OTHER)
    api({ 'GET /teams': teamList })
    const w = await mountCreate()
    expect(w.get('h1').text()).toBe('Create a team')
    expect((w.get('#team-display-name').element as HTMLInputElement).value).toBe('Mina Torres')
    expect(w.get('#team-name').attributes('autocomplete')).toBe('off')
    expect(w.get('label[for="team-name"]').text()).toBe('Team name')
  })

  it('sends a signed-out visitor to sign in, coming back here', async () => {
    api({ 'GET /teams': () => fail(401, 'unauthenticated') })
    const w = await mountCreate()
    expect(w.router.currentRoute.value.name).toBe('login')
    expect(w.router.currentRoute.value.query.next).toBe('/teams/new')
  })

  it('still shows the form, with no name filled in, when the teams list fails', async () => {
    api({ 'GET /teams': () => fail(503, 'internal') })
    const w = await mountCreate()
    expect(w.router.currentRoute.value.name).toBe('create-team')
    expect((w.get('#team-display-name').element as HTMLInputElement).value).toBe('')
  })

  it('checks both fields on submit, trimmed, and focuses the first invalid one', async () => {
    const sent = api({ 'GET /teams': teamList })
    const w = await mountCreate()
    await fill(w, '   ', '')
    expect(w.get('#team-name-error').text()).toBe('Enter a team name.')
    expect(w.get('#team-display-name-error').text()).toBe('Enter your name.')
    expect(w.get('#team-name').attributes('aria-invalid')).toBe('true')
    expect(w.get('#team-name').attributes('aria-describedby')).toBe(
      'team-name-error team-name-help',
    )
    expect(document.activeElement).toBe(w.get('#team-name').element)

    await fill(w, 'x'.repeat(41), 'Sam')
    expect(w.get('#team-name-error').text()).toBe('Use 40 characters or fewer.')
    expect(sent).toEqual([])
  })

  it("shows the server's field error on its field", async () => {
    api({
      'GET /teams': teamList,
      'POST /teams': () =>
        fail(422, 'validation_failed', { displayName: [{ code: 'too_big', message: 'raw' }] }),
    })
    const w = await mountCreate()
    await fill(w, 'Friday', 'Sam')
    expect(w.find('#team-display-name-error').exists()).toBe(true)
    expect(document.activeElement).toBe(w.get('#team-display-name').element)
  })

  it('at the limit, warns, keeps the entry, and focuses the alert title', async () => {
    api({ 'GET /teams': teamList, 'POST /teams': () => fail(409, 'team_limit_reached') })
    const w = await mountCreate()
    await fill(w, 'Fourth team', 'Sam')
    const alert = w.get('.mt-alert--warning[role="alert"]')
    expect(alert.text()).toContain('You already have 3 teams you created')
    expect(document.activeElement).toBe(alert.get('.mt-alert__title').element)
    expect((w.get('#team-name').element as HTMLInputElement).value).toBe('Fourth team')
  })

  const offline = 'Check your connection and try again.'
  const tooFast = 'You’re going a bit fast. Wait a minute, then try again.'
  const ourSide = 'Something went wrong on our side. Try again in a moment.'
  it.each<[string, string, Route]>([
    ['no response', offline, () => Promise.reject(new TypeError('Failed to fetch'))],
    ['a timeout', offline, () => Promise.reject(new DOMException('late', 'TimeoutError'))],
    ['too many requests', tooFast, () => fail(429, 'rate_limited')],
    ['a firewall limit', tooFast, () => new Response('Too Many Requests', { status: 429 })],
    ['a server error', ourSide, () => fail(500, 'internal')],
    ['a refusal', ourSide, () => fail(403, 'forbidden')],
    ['an unreadable answer', ourSide, () => new Response('<html>', { status: 502 })],
  ])('%s keeps the entry, says "%s", and offers Try again', async (_what, text, answer) => {
    api({ 'GET /teams': teamList, 'POST /teams': answer })
    const w = await mountCreate()
    await fill(w, 'Friday', 'Sam')
    const alert = w.get('[role="alert"]')
    expect(alert.get('.mt-alert__title').text()).toBe("Couldn't create the team")
    expect(alert.text()).toContain(`Your entry is still here. ${text}`)
    expect(alert.text()).not.toContain('raw')
    expect((w.get('#team-name').element as HTMLInputElement).value).toBe('Friday')
    expect(w.get('button[type="submit"]').text()).toBe('Try again')
  })

  it('shows only the latest message through team limit, offline, too fast, and limit again', async () => {
    let settle!: { resolve: (r: Response) => void; reject: (e: Error) => void }
    api({
      'GET /teams': teamList,
      'POST /teams': () =>
        new Promise<Response>((resolve, reject) => (settle = { resolve, reject })),
    })
    const w = await mountCreate()
    const messages = () => w.findAll('[role="alert"]').map((a) => a.text())
    const button = () => w.get('button[type="submit"]').text()
    const atLimit = () => settle.resolve(fail(409, 'team_limit_reached'))
    const steps: [() => void, string, string][] = [
      [atLimit, 'You already have 3 teams', 'Create team'],
      [() => settle.reject(new TypeError('Failed to fetch')), offline, 'Try again'],
      [() => settle.resolve(fail(429, 'rate_limited')), tooFast, 'Try again'],
      [atLimit, 'You already have 3 teams', 'Create team'],
    ]
    for (const [answer, text, label] of steps) {
      await fill(w, 'Friday', 'Sam')
      expect(button()).toBe('Creating team…')
      expect(messages()).toEqual([])
      answer()
      await flushPromises()
      expect(messages()).toEqual([expect.stringContaining(text)])
      expect(button()).toBe(label)
    }
  })

  it('while creating, ignores presses and holds the fields', async () => {
    let answer!: (r: Response) => void
    const sent = api({
      'GET /teams': teamList,
      'POST /teams': () => new Promise<Response>((resolve) => (answer = resolve)),
    })
    const w = await mountCreate()
    await fill(w, 'Friday', 'Sam')
    const button = w.get('button[type="submit"]')
    expect(button.text()).toBe('Creating team…')
    expect(button.attributes('aria-busy')).toBe('true')
    expect(w.get('.ct-fields').attributes('inert')).toBeDefined()
    expect(w.get('.ct-cancel').attributes('aria-disabled')).toBe('true')
    await w.get('form').trigger('submit')
    expect(sent).toHaveLength(1)
    answer(fail(500, 'internal'))
    await flushPromises()
  })

  it('on success, remembers the new team and opens its logger', async () => {
    const sent = api({
      'GET /teams': teamList,
      'POST /teams': () => json(201, buildTeam({ teamId: NEW_ID, name: 'Friday', role: 'admin' })),
    })
    const w = await mountCreate()
    await fill(w, '  Friday  ', ' Sam ')
    expect(sent).toEqual([{ name: 'Friday', displayName: 'Sam' }])
    expect(localStorage.getItem(LAST_TEAM_KEY)).toBe(NEW_ID)
    expect(w.router.currentRoute.value.path).toBe(`/t/${NEW_ID}`)
  })
})

describe('trying again after a lost answer (#709)', () => {
  const made = buildTeam({ teamId: NEW_ID, name: 'Friday', role: 'admin' })
  const lost = () => Promise.reject(new TypeError('Failed to fetch'))
  const created = () => json(201, made)
  /** Loads the page with `atOpen` as the list, loses the answer to the first create, then lists `later`. */
  async function loseAnswer({
    atOpen = teamList,
    later,
    answer = lost,
  }: {
    atOpen?: Route
    later: Route
    answer?: Route
  }) {
    const routes: Record<string, Route> = { 'GET /teams': atOpen, 'POST /teams': answer }
    const sent = api(routes)
    const w = await mountCreate()
    routes['GET /teams'] = later
    await fill(w, ' Friday ', 'Sam')
    expect(w.get('[role="alert"]').text()).toContain("Couldn't create the team")
    expect(sent).toHaveLength(1)
    routes['POST /teams'] = created
    const again = async () => {
      await w.get('form').trigger('submit')
      await flushPromises()
    }
    return Object.assign(w, { sent, routes, again })
  }
  const listing =
    (...added: ReturnType<typeof buildTeam>[]) =>
    () =>
      json(200, buildTeams({ teams: [...teams, ...added] }))

  it.each<[string, Route]>([
    ['a dropped connection', lost],
    ['a timeout', () => Promise.reject(new DOMException('late', 'TimeoutError'))],
    ['an unreadable answer', () => new Response('<html>', { status: 201 })],
    ['a gateway error page', () => new Response('<html>', { status: 502 })],
  ])('after %s, opens the team that was made instead of making a second', async (_what, answer) => {
    const w = await loseAnswer({ later: listing(made), answer })
    await w.again()
    expect(w.sent).toHaveLength(1)
    expect(w.router.currentRoute.value.path).toBe(`/t/${NEW_ID}`)
    expect(localStorage.getItem(LAST_TEAM_KEY)).toBe(NEW_ID)
    expect(newTeam.value).toEqual({ teamId: NEW_ID, name: 'Friday' })
  })

  it.each([
    ['no new team', []],
    ['a new team with another name', [buildTeam({ ...made, name: 'Saturday' })]],
    ['a new team they only joined', [buildTeam({ ...made, role: 'member' })]],
  ])('sends the create again when the list has %s', async (_what, added) => {
    const w = await loseAnswer({ later: listing(...added) })
    await w.again()
    expect(w.sent).toEqual(Array(2).fill({ name: 'Friday', displayName: 'Sam' }))
    expect(w.router.currentRoute.value.path).toBe(`/t/${NEW_ID}`)
  })

  it('sends it again when their only team with that name was there at the start', async () => {
    const old = buildTeam({ teamId: OTHER, name: 'Friday', role: 'admin' })
    const list = () => json(200, buildTeams({ teams: [old] }))
    const w = await loseAnswer({ atOpen: list, later: list })
    await w.again()
    expect(w.sent).toHaveLength(2)
    expect(w.router.currentRoute.value.path).toBe(`/t/${NEW_ID}`)
  })

  it('sends nothing and keeps the entry while the list fails, then opens the team once it loads', async () => {
    const w = await loseAnswer({ later: () => fail(503, 'unavailable') })
    await w.again()
    expect(w.sent).toHaveLength(1)
    expect(w.get('[role="alert"]').text()).toContain("Couldn't create the team")
    expect((w.get('#team-name').element as HTMLInputElement).value).toBe(' Friday ')
    w.routes['GET /teams'] = listing(made)
    await w.again()
    expect(w.sent).toHaveLength(1)
    expect(w.router.currentRoute.value.path).toBe(`/t/${NEW_ID}`)
  })

  it('with no list at the start, takes no team for the new one until it has seen a list', async () => {
    const old = buildTeam({ teamId: OTHER, name: 'Friday', role: 'admin' })
    const w = await loseAnswer({
      atOpen: () => fail(503, 'unavailable'),
      later: () => json(200, buildTeams({ teams: [old] })),
    })
    w.routes['POST /teams'] = lost
    await w.again()
    expect(w.sent).toHaveLength(2)
    expect(w.router.currentRoute.value.name).toBe('create-team')
    w.routes['GET /teams'] = () => json(200, buildTeams({ teams: [old, made] }))
    await w.again()
    expect(w.sent).toHaveLength(2)
    expect(w.router.currentRoute.value.path).toBe(`/t/${NEW_ID}`)
  })

  it('still finds the first lost team after another name was tried and lost too', async () => {
    const w = await loseAnswer({ later: listing(made) })
    w.routes['POST /teams'] = lost
    await fill(w, 'Saturday')
    expect(w.sent).toHaveLength(2)
    await fill(w, 'Friday')
    expect(w.sent).toHaveLength(2)
    expect(w.router.currentRoute.value.path).toBe(`/t/${NEW_ID}`)
  })

  it('ignores a second press while the list is still loading', async () => {
    let answer!: (r: Response) => void
    const later = vi.fn(() => new Promise<Response>((resolve) => (answer = resolve)))
    const w = await loseAnswer({ later })
    await w.again()
    await w.again()
    expect(later).toHaveBeenCalledTimes(1)
    answer(listing()())
    await flushPromises()
    expect(later).toHaveBeenCalledTimes(1)
    expect(w.sent).toHaveLength(2)
    expect(w.router.currentRoute.value.path).toBe(`/t/${NEW_ID}`)
  })

  it.each([
    ['has the team', [made]],
    ['has no such team', []],
  ])('does nothing more if they leave before a list that %s arrives', async (_what, added) => {
    let answer!: (r: Response) => void
    const w = await loseAnswer({ later: () => new Promise((resolve) => (answer = resolve)) })
    await w.again()
    await w.router.push('/privacy')
    answer(listing(...added)())
    await flushPromises()
    expect(w.sent).toHaveLength(1)
    expect(w.router.currentRoute.value.path).toBe('/privacy')
  })

  it.each<[string, Route]>([
    [
      'a field error',
      () => fail(422, 'validation_failed', { name: [{ code: 'x', message: 'x' }] }),
    ],
    ['the team limit', () => fail(409, 'team_limit_reached')],
  ])('after %s, sends the next try without loading the list', async (_what, refusal) => {
    const routes: Record<string, Route> = { 'GET /teams': teamList, 'POST /teams': refusal }
    const sent = api(routes)
    const w = await mountCreate()
    const lists = () => vi.mocked(fetch).mock.calls.filter(([, init]) => !init?.body).length
    const before = lists()
    await fill(w, 'Friday', 'Sam')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(sent).toHaveLength(2)
    expect(lists()).toBe(before)
  })
})

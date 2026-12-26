// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { shallowRef } from 'vue'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import type { Deck } from '../../../shared/contracts/decks'
import type { TeamsResponse } from '../../../shared/contracts/teams'
import {
  clearPrivateState,
  loadSession,
  refreshSession,
  resetSessionForTests,
  TEAM_LIST,
} from '../../../src/composables/useSession'
import { newTeam, welcomeTeam } from '../../../src/composables/useWelcome'
import { LOAD_TIMEOUT_MS } from '../../../src/lib/api'
import LoggerPage from '../../../src/pages/LoggerPage.vue'
import {
  bootstrapFixture,
  stallRequests,
  TEST_TEAM_ID,
  teamRoute,
  teamTestRoutes,
  TEAM_ROUTE,
} from './session-fixture'
import { buildBootstrap, type BootstrapOverrides } from '../../builders/bootstrap'
import { buildMatch } from '../../builders/matches'
import { buildTeam, buildTeams } from '../../builders/teams'

const deck: Deck = {
  id: 'd1',
  name: 'Rakdos Midrange',
  format: 'pioneer',
  archetype: { id: 'a0', displayName: 'Rakdos Midrange' },
  owner: { membershipId: bootstrapFixture.viewer.membershipId, displayName: 'Sam' },
  archivedAt: null,
  hasMatches: true,
  version: 1,
}
const savedMatch = buildMatch()
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const refuse = (fieldErrors: object) => () =>
  json(422, { error: { code: 'validation_failed', message: 'x', requestId: 'r', fieldErrors } })

async function setup(
  boot: BootstrapOverrides,
  onSave: () => Response | Promise<Response> = () => json(201, savedMatch),
  onOther: (url: string, init?: RequestInit) => Response | Promise<Response> = () =>
    new Response(null, { status: 204 }),
  /** Runs after the session reset, before the page mounts. */
  before: () => void = () => undefined,
  teamList = shallowRef<TeamsResponse | null>(null),
) {
  resetSessionForTests()
  localStorage.clear()
  before()
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url, init) =>
    url.endsWith('/bootstrap')
      ? json(200, buildBootstrap(boot))
      : url.endsWith('/matches')
        ? onSave()
        : onOther(url, init),
  )
  vi.stubGlobal('fetch', fetch)
  await loadSession(TEST_TEAM_ID)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: teamTestRoutes({ logger: LoggerPage }),
  })
  await router.push(teamRoute())
  const wrapper = mount(
    { template: '<RouterView />' },
    {
      global: { plugins: [router], provide: { [TEAM_LIST as symbol]: teamList } },
      attachTo: document.body,
    },
  )
  await flushPromises()
  const button = (name: string) => wrapper.findAll('button').find((b) => b.text().startsWith(name))!
  return { wrapper, router, fetch, button }
}

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})
const confirm = vi.fn(() => true)
beforeEach(() => {
  confirm.mockReturnValue(true)
  vi.stubGlobal('confirm', confirm)
})
enableAutoUnmount(afterEach)
afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('logger page', () => {
  it('asks for a first deck when there are none, with no Save button', async () => {
    const { wrapper } = await setup({ decks: [] })
    expect(wrapper.text()).toContain('Add a deck to start logging')
    const create = wrapper.get(`a[href="${TEAM_ROUTE}/decks"]`)
    expect(create.text()).toBe('Create a deck')
    expect(create.get('svg').attributes('aria-hidden')).toBe('true')
    expect(wrapper.find('button[type="submit"]').exists()).toBe(false)
  })

  it('welcomes a new member until they start logging', async () => {
    const { wrapper, button } = await setup({ decks: [deck], rememberedDeckId: 'd1' })
    welcomeTeam.value = 'Team Thursday'
    await flushPromises()
    expect(wrapper.get('.mt-alert--success[role="status"]').text()).toContain(
      'Welcome to Team Thursday',
    )
    await button("Don't know?").trigger('click')
    expect(wrapper.text()).not.toContain('Welcome to')
    expect(welcomeTeam.value).toBeNull()
  })

  it('shows a team just created as ready, with the invite prompt, until its first match', async () => {
    const created = () => (newTeam.value = { teamId: TEST_TEAM_ID, name: 'Friday Testing' })
    // Still a member: the capability decides, not the role.
    const inviter = { canInvite: true, canManageMembers: true, canManageArchetypes: true }
    const first = await setup({ decks: [], capabilities: inviter }, undefined, undefined, created)
    const alert = first.wrapper.get('.mt-alert--success[role="status"]')
    expect(alert.text()).toContain('Friday Testing is ready')
    expect(document.activeElement).toBe(alert.get('.mt-alert__title').element)
    const invite = first.wrapper.get('section[aria-labelledby="invite-title"]')
    expect(invite.text()).toContain('Nobody else is on Friday Testing yet.')
    expect(invite.get('a').attributes('href')).toBe(`${TEAM_ROUTE}/team`)
    first.wrapper.unmount()
    expect(newTeam.value).toBeNull() // leaving the logger retires it, like the save alert

    // Another team's logger says nothing; nor does a team without invite rights get the prompt.
    const elsewhere = () => (newTeam.value = { teamId: 'another-team', name: 'Friday Testing' })
    const other = await setup({ decks: [] }, undefined, undefined, elsewhere)
    expect(other.wrapper.text()).not.toContain('is ready')
    other.wrapper.unmount()
    const member = await setup({ decks: [] }, undefined, undefined, created)
    expect(member.wrapper.text()).toContain('is ready')
    expect(member.wrapper.find('section[aria-labelledby="invite-title"]').exists()).toBe(false)
    member.wrapper.unmount()

    const { wrapper, button } = await setup(
      { decks: [deck], rememberedDeckId: 'd1' },
      undefined,
      undefined,
      created,
    )
    await button("Don't know?").trigger('click')
    expect(wrapper.text()).toContain('is ready') // stays while logging, unlike the join welcome
    for (const r of ['Win', 'Loss', 'Win']) await button(r).trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.text()).not.toContain('is ready')
    expect(newTeam.value).toBeNull()
  })

  it('preselects the remembered deck', async () => {
    const { wrapper } = await setup({ decks: [deck], rememberedDeckId: 'd1' })
    expect(wrapper.get('#deck-value').text()).toContain('Rakdos Midrange')
  })

  it('keeps the note collapsed, with the privacy hint once it opens', async () => {
    const { wrapper } = await setup({ decks: [deck], rememberedDeckId: 'd1' })
    const toggle = wrapper.get('[aria-controls="note-panel"]')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(wrapper.get('#note-panel').attributes('hidden')).toBeDefined()
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(wrapper.get('textarea').attributes('aria-describedby')).toBe('note-help')
    expect(wrapper.get('#note-help').text()).toContain(
      "Don't include opponents' names or personal details.",
    )
  })

  it('asks for a deck when the remembered one is archived', async () => {
    const archived = { ...deck, id: 'd9', archivedAt: '2026-12-01T00:00:00Z' }
    const { wrapper } = await setup({ decks: [deck, archived], rememberedDeckId: 'd9' })
    expect(wrapper.get('#deck-value').text()).toContain('Your last deck was archived.')
  })

  it('refuses an incomplete entry with a summary and field errors, focusing the first', async () => {
    const { wrapper, fetch } = await setup(
      { decks: [deck], rememberedDeckId: 'd1' },
      undefined,
      () => json(200, { archetypes: [] }),
    )
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain("Can't save yet")
    expect(wrapper.get('#opp-error').text()).toBe(
      "Choose the opponent's archetype, or mark it as Unknown.",
    )
    expect(wrapper.text()).toContain('Enter at least one game result, or switch to Match only.')
    expect(document.activeElement?.id).toBe('opp-input')
    expect(fetch.mock.calls.filter(([u]) => String(u).endsWith('/matches'))).toHaveLength(0)
  })

  describe('which team the saved message names (#742)', () => {
    const one = [buildTeam({ teamId: TEST_TEAM_ID, name: 'Team Thursday' })]
    const two = [buildTeam({ teamId: 'other', name: 'Friday Testing' }), ...one]
    async function saveOn(
      teamList: Parameters<typeof setup>[4],
      onSave?: Parameters<typeof setup>[1],
    ) {
      const { wrapper, button } = await setup(
        { decks: [deck], rememberedDeckId: 'd1', team: { name: 'Team Thursday' } },
        onSave,
        undefined,
        undefined,
        teamList,
      )
      await button("Don't know?").trigger('click')
      for (const r of ['Win', 'Loss', 'Win']) await button(r).trigger('click')
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      return () => wrapper.get('form > [role="status"] .mt-alert__title').text()
    }

    it.each([
      ['no team on one team', one, 'Saved: Win 2–1 vs Unknown archetype'],
      ['this team on two', two, 'Saved to Team Thursday: Win 2–1 vs Unknown archetype'],
    ])('names %s', async (_what, teams, text) => {
      const title = await saveOn(shallowRef(buildTeams({ teams })))
      expect(title()).toBe(text)
    })

    it('names the team the save started on, whatever is loaded when it answers', async () => {
      let answer!: (r: Response) => void
      const pending = new Promise<Response>((resolve) => (answer = resolve))
      const title = await saveOn(shallowRef(buildTeams({ teams: two })), () => pending)
      vi.mocked(fetch).mockResolvedValueOnce(
        json(200, buildBootstrap({ decks: [deck], team: { name: 'Friday Testing' } })),
      )
      await refreshSession()
      answer(json(201, savedMatch))
      await flushPromises()
      expect(title()).toBe('Saved to Team Thursday: Win 2–1 vs Unknown archetype')
    })

    it('names the team when the list arrives during the save, and is announced once', async () => {
      let answer!: (r: Response) => void
      const pending = new Promise<Response>((resolve) => (answer = resolve))
      const teamList = shallowRef<TeamsResponse | null>(null)
      const title = await saveOn(teamList, () => pending)
      const announced: string[] = []
      const observer = new MutationObserver(() => announced.push(title()))
      observer.observe(document.querySelector('form > [role="status"]')!, {
        childList: true,
        characterData: true,
        subtree: true,
      })
      teamList.value = buildTeams({ teams: two })
      await flushPromises()
      expect(announced).toEqual([])
      answer(json(201, savedMatch))
      await flushPromises()
      expect(announced).toEqual(['Saved to Team Thursday: Win 2–1 vs Unknown archetype'])
      observer.disconnect()
    })

    it('keeps its words when the teams list loads later, so it is announced once', async () => {
      const teamList = shallowRef<TeamsResponse | null>(null)
      const title = await saveOn(teamList)
      teamList.value = buildTeams({ teams: two })
      await flushPromises()
      expect(title()).toBe('Saved: Win 2–1 vs Unknown archetype')
    })
  })

  it('saves, confirms with the server result, keeps the deck, and clears the rest', async () => {
    const { wrapper, button } = await setup({ decks: [deck], rememberedDeckId: 'd1' })
    await button("Don't know?").trigger('click')
    for (const r of ['Win', 'Loss', 'Win']) await button(r).trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    const status = wrapper.get('form > [role="status"]')
    expect(status.text()).toContain('Saved: Win 2–1 vs Unknown archetype')
    expect(wrapper.get('#deck-value').text()).toContain('Rakdos Midrange')
    expect(wrapper.find('.mt-selection').exists()).toBe(false)
    expect(wrapper.text()).toContain("Tap game 1's result")
    expect(document.activeElement?.id).toBe('opp-input')

    await button("Don't know?").trigger('click') // the next entry starts
    expect(status.text()).toBe('')
  })

  it('keeps the entry when saving fails and offers Try again', async () => {
    const { wrapper, button } = await setup({ decks: [deck], rememberedDeckId: 'd1' }, () => {
      throw new TypeError('offline')
    })
    await button("Don't know?").trigger('click')
    await button('Win').trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain("Couldn't save the match")
    expect(wrapper.get('[role="alert"]').text()).toContain('Check your connection and try again.')
    expect(wrapper.get('button[type="submit"]').text()).toBe('Try again')
    expect(document.activeElement).toBe(wrapper.get('button[type="submit"]').element)
    expect(wrapper.get('.mt-selection').text()).toBe('Unknown archetype')
  })

  it('says “reload the page”, not “check your connection”, when the server fails', async () => {
    const { wrapper, button } = await setup({ decks: [deck], rememberedDeckId: 'd1' }, () =>
      json(500, { error: { code: 'internal', message: 'boom', requestId: 'r' } }),
    )
    await button("Don't know?").trigger('click')
    await button('Win').trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    const alert = wrapper.get('[role="alert"]').text()
    expect(alert).toContain('Try again. If it keeps failing, reload the page.')
    expect(alert).not.toContain('Check your connection')
    expect(alert).not.toContain('boom')
  })

  it('shows fixed text, not raw validator text, for a server field error', async () => {
    const { wrapper, button } = await setup({ decks: [deck], rememberedDeckId: 'd1' }, () =>
      json(422, {
        error: {
          code: 'validation_failed',
          message: 'x',
          requestId: 'r',
          fieldErrors: { opponent: [{ code: 'invalid_type', message: 'Invalid input: raw' }] },
        },
      }),
    )
    await button("Don't know?").trigger('click')
    await button('Win').trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.text()).toContain('Check this field and try again.')
    expect(wrapper.text()).not.toContain('Invalid input: raw')
  })

  it('says nothing matches only once the list has loaded, not while it loads or after it failed (#599)', async () => {
    let answer!: (r: Response) => void
    const visit = async () => {
      const { wrapper } = await setup(
        { decks: [deck], rememberedDeckId: 'd1' },
        undefined,
        (url) =>
          url.includes('/archetypes?')
            ? new Promise<Response>((r) => (answer = r))
            : new Response(null, { status: 204 }),
      )
      await wrapper.get('input[role="combobox"]').setValue('Zzz')
      return wrapper
    }
    const NO_MATCH = 'No Pioneer archetype matches “Zzz”.'
    const failing = await visit()
    expect(failing.text()).not.toContain(NO_MATCH)
    answer(json(500, {}))
    await flushPromises()
    expect(failing.text()).toContain("Couldn't load the archetypes")
    expect(failing.text()).not.toContain(NO_MATCH)
    expect(failing.text()).toContain('Create “Zzz”')
    failing.unmount()

    const empty = await visit()
    answer(json(200, { archetypes: [] }))
    await flushPromises()
    expect(empty.text()).toContain(NO_MATCH)
  })

  it('makes the fields inert while saving, and live again after', async () => {
    let answer!: (r: Response) => void
    const { wrapper, button } = await setup(
      { decks: [deck], rememberedDeckId: 'd1' },
      () => new Promise<Response>((r) => (answer = r)),
    )
    await button("Don't know?").trigger('click')
    await button('Win').trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('.mt-logger__fields').attributes('inert')).toBeDefined()

    answer(json(201, savedMatch))
    await flushPromises()
    expect(wrapper.get('.mt-logger__fields').attributes('inert')).toBeUndefined()
  })

  it('ignores a slow catalog for a format the deck no longer has', async () => {
    const modern: Deck = { ...deck, id: 'd2', name: 'Murktide', format: 'modern' }
    const arch = (id: string, format: string, displayName: string) => ({
      id,
      format,
      displayName,
      canonicalId: id,
    })
    let pioneer!: (r: Response) => void
    const { wrapper } = await setup(
      { decks: [deck, modern], rememberedDeckId: 'd1' },
      undefined,
      (url) =>
        url.includes('format=pioneer')
          ? new Promise<Response>((r) => (pioneer = r))
          : json(200, { archetypes: [arch('m1', 'modern', 'Murktide Regenesis')] }),
    )
    await wrapper.get('button.mt-deck-picker').trigger('click')
    await wrapper
      .findAll('[role="option"]')
      .find((o) => o.text().includes('Murktide'))!
      .trigger('click')
    await flushPromises()
    expect(pioneer).toBeTypeOf('function') // the pioneer load really was still pending
    pioneer(json(200, { archetypes: [arch('p1', 'pioneer', 'Rakdos Midrange')] })) // late
    await flushPromises()

    await wrapper.get('input[role="combobox"]').trigger('focus')
    expect(wrapper.findAll('#opp-list [role="option"]').map((o) => o.text())).toEqual([
      'Murktide Regenesis',
    ])
  })

  it("drops the old format's archetypes while the new format's list loads", async () => {
    const modern: Deck = { ...deck, id: 'd2', name: 'Murktide', format: 'modern' }
    const p1 = { id: 'p1', format: 'pioneer', displayName: 'Izzet Phoenix', canonicalId: 'p1' }
    const { wrapper } = await setup(
      { decks: [deck, modern], rememberedDeckId: 'd1' },
      undefined,
      (url) =>
        url.includes('format=pioneer') ? json(200, { archetypes: [p1] }) : new Promise(() => {}),
    )
    const offered = async () => {
      await wrapper.get('input[role="combobox"]').trigger('focus')
      return wrapper.findAll('#opp-list [role="option"]').map((o) => o.text())
    }
    expect(await offered()).toEqual(['Izzet Phoenix'])
    await wrapper.get('button.mt-deck-picker').trigger('click')
    await wrapper
      .findAll('[role="option"]')
      .find((o) => o.text().includes('Murktide'))!
      .trigger('click')
    await flushPromises()
    expect(await offered()).toEqual([])
  })

  it('ignores a slow catalog failure for a format the deck no longer has', async () => {
    const modern: Deck = { ...deck, id: 'd2', name: 'Murktide', format: 'modern' }
    let pioneer!: (r: Response) => void
    const { wrapper } = await setup(
      { decks: [deck, modern], rememberedDeckId: 'd1' },
      undefined,
      (url) =>
        url.includes('format=pioneer')
          ? new Promise<Response>((r) => (pioneer = r))
          : json(200, { archetypes: [] }),
    )
    await wrapper.get('button.mt-deck-picker').trigger('click')
    await wrapper
      .findAll('[role="option"]')
      .find((o) => o.text().includes('Murktide'))!
      .trigger('click')
    await flushPromises()
    pioneer(new Response('<html>', { status: 502 })) // the old format's load fails late
    await flushPromises()
    expect(wrapper.text()).not.toContain("Couldn't load the archetypes")
  })

  it('says so when the archetypes never load, and keeps what was entered (#574)', async () => {
    const { silent, expire } = stallRequests(LOAD_TIMEOUT_MS)
    const { wrapper, button } = await setup(
      { decks: [deck], rememberedDeckId: 'd1' },
      undefined,
      (_url, init) => silent(init),
    )
    await button('Add note').trigger('click')
    await wrapper.get('textarea').setValue('Kept a slow hand')
    expect(wrapper.text()).not.toContain("Couldn't load the archetypes")
    expire()
    await flushPromises()
    expect(wrapper.text()).toContain("Couldn't load the archetypes")
    expect(wrapper.get('textarea').element.value).toBe('Kept a slow hand')
    expect(wrapper.get('button.mt-deck-picker').text()).toContain('Rakdos Midrange')
  })

  it('shows a server deck error on the deck, focuses it, and retries with the same key', async () => {
    let calls = 0
    const { wrapper, button, fetch } = await setup({ decks: [deck], rememberedDeckId: 'd1' }, () =>
      ++calls === 1
        ? json(422, {
            error: {
              code: 'validation_failed',
              message: 'x',
              requestId: 'r',
              fieldErrors: { deckId: [{ code: 'deck_unavailable', message: 'x' }] },
            },
          })
        : json(201, savedMatch),
    )
    await button("Don't know?").trigger('click')
    await button('Win').trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    const message = 'That deck is no longer available. Choose a deck.'
    expect(wrapper.get('[role="alert"]').text()).toContain(message)
    expect(wrapper.get('#deck-error').text()).toBe(message)
    expect(document.activeElement?.classList.contains('mt-deck-picker')).toBe(true)

    await wrapper.get('form').trigger('submit')
    await flushPromises()
    const keys = fetch.mock.calls
      .filter(([u]) => String(u).endsWith('/matches'))
      .map(([, init]) => JSON.parse(init!.body as string).idempotencyKey)
    expect(keys).toHaveLength(2)
    expect(keys[0]).toBe(keys[1])
  })

  it('focuses the result when it is the first thing missing', async () => {
    const { wrapper, button } = await setup({ decks: [deck], rememberedDeckId: 'd1' })
    await button("Don't know?").trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('#result-error').text()).toBe(
      'Enter at least one game result, or switch to Match only.',
    )
    expect(document.activeElement?.textContent?.trim()).toBe('Win')
  })

  it('clears the opponent with the chip button', async () => {
    const { wrapper, button } = await setup({ decks: [deck], rememberedDeckId: 'd1' })
    await button("Don't know?").trigger('click')
    expect(wrapper.find('.mt-selection').exists()).toBe(true)
    await wrapper.get('[aria-label="Clear opponent"]').trigger('click')
    expect(wrapper.find('.mt-selection').exists()).toBe(false)
    expect(wrapper.find('input[role="combobox"]').exists()).toBe(true)
  })

  it('leaves an empty draft without asking', async () => {
    const { router } = await setup({ decks: [deck], rememberedDeckId: 'd1' })
    await router.push(teamRoute('/results'))
    expect(confirm).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe(teamRoute('/results'))
  })

  it('creates an archetype inline for the deck’s format and selects it', async () => {
    const created = { id: 'a9', format: 'pioneer', displayName: 'Mono Green', canonicalId: 'a9' }
    const { wrapper, fetch } = await setup({ decks: [deck], rememberedDeckId: 'd1' })
    fetch.mockImplementation(async (url: string, init?: RequestInit) =>
      url.endsWith('/archetypes') && init?.method === 'POST'
        ? json(201, { archetype: created, created: true })
        : url.includes('/archetypes?format=pioneer')
          ? json(200, { archetypes: [created] })
          : new Response(null, { status: 204 }),
    )
    const input = wrapper.get('input[role="combobox"]')
    await input.setValue('Mono Green')
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()

    const post = fetch.mock.calls.find(
      ([u, i]) => String(u).endsWith('/archetypes') && i?.method === 'POST',
    )
    expect(JSON.parse(post![1]!.body as string)).toEqual({
      format: 'pioneer',
      displayName: 'Mono Green',
    })
    expect(wrapper.get('.mt-selection').text()).toBe('Mono Green')
  })

  /**
   * Creates "Rhinos" while the archetype list never answers. A `held` create waits for
   * `finishCreate`, which gives it `answer`.
   */
  async function createRhinos(held: boolean, answer?: () => Response) {
    const { silent, expire } = stallRequests(LOAD_TIMEOUT_MS)
    const rhinos = { id: 'a9', format: 'pioneer', displayName: 'Rhinos', canonicalId: 'a9' }
    const created = answer ?? (() => json(201, { archetype: rhinos, created: true }))
    let release = () => {}
    const page = await setup({ decks: [deck], rememberedDeckId: 'd1' }, undefined, (url, init) => {
      if (url.includes('/archetypes?')) return silent(init)
      if (!url.endsWith('/archetypes')) return new Response(null, { status: 204 })
      return held ? new Promise((resolve) => (release = () => resolve(created()))) : created()
    })
    const input = page.wrapper.get('input[role="combobox"]')
    await input.setValue('Rhinos')
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    const finishCreate = async () => {
      release()
      await flushPromises()
    }
    const listTimesOut = async () => {
      expire()
      await flushPromises()
    }
    return { ...page, finishCreate, listTimesOut }
  }

  it('selects a created archetype without waiting for a list that never loads (#574)', async () => {
    const { wrapper, listTimesOut } = await createRhinos(false)
    expect(wrapper.get('.mt-selection').text()).toBe('Rhinos')
    await listTimesOut()
    expect(wrapper.get('.mt-selection').text()).toBe('Rhinos')
    expect(wrapper.text()).not.toContain("Couldn't create the archetype")
  })

  it('says the list failed only while no opponent is chosen (#592)', async () => {
    const LOAD_FAILED = "Couldn't load the archetypes"
    const { wrapper, button, listTimesOut } = await createRhinos(false)
    const clear = () => wrapper.get('[aria-label="Clear opponent"]').trigger('click')
    await listTimesOut()
    expect(wrapper.text()).not.toContain(LOAD_FAILED) // Rhinos is chosen
    await clear()
    expect(wrapper.text()).toContain(LOAD_FAILED)
    await wrapper.get('form').trigger('submit') // also in place of "choose the opponent"
    expect(wrapper.get('#opp-error').text()).toContain(LOAD_FAILED)
    await button("Don't know?").trigger('click')
    expect(wrapper.text()).not.toContain(LOAD_FAILED)

    for (const r of ['Win', 'Win']) await button(r).trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.find('.mt-selection').exists()).toBe(false) // the next match
    expect(wrapper.text()).toContain(LOAD_FAILED)
  })

  it.each(['saving the match', 'pressing Clear'])(
    'empties the search box after creating an archetype and %s (#606)',
    async (how) => {
      const arch = (id: string, displayName: string) => ({
        id,
        format: 'pioneer',
        displayName,
        canonicalId: id,
      })
      const { wrapper, button } = await setup(
        { decks: [deck], rememberedDeckId: 'd1' },
        undefined,
        (url, init) =>
          url.includes('/archetypes?')
            ? json(200, { archetypes: [arch('a1', 'Izzet Phoenix'), arch('a9', 'Rhinos')] })
            : init?.method === 'POST' && url.endsWith('/archetypes')
              ? json(201, { archetype: arch('a8', 'Zzz'), created: true })
              : new Response(null, { status: 204 }),
      )
      const box = () => wrapper.get<HTMLInputElement>('input[role="combobox"]')
      await box().setValue('Zzz')
      await box().trigger('keydown', { key: 'Enter' })
      await flushPromises()
      expect(wrapper.get('.mt-selection').text()).toBe('Zzz')

      if (how === 'pressing Clear') {
        await wrapper.get('[aria-label="Clear opponent"]').trigger('click')
      } else {
        for (const r of ['Win', 'Win']) await button(r).trigger('click')
        await wrapper.get('form').trigger('submit')
        await flushPromises()
      }
      expect(box().element.value).toBe('')
      expect(wrapper.findAll('#opp-list [role="option"]').map((o) => o.text())).toEqual([
        'Izzet Phoenix',
        'Rhinos',
        'Zzz',
      ])
    },
  )

  it('offers a created archetype from then on, but never under another format', async () => {
    const arch = (id: string, format: string, displayName: string) => ({
      id,
      format,
      displayName,
      canonicalId: id,
    })
    const modern: Deck = { ...deck, id: 'd2', name: 'Murktide', format: 'modern' }
    let pioneerList!: (r: Response) => void
    const created = ['Rhinos', 'Scapeshift']
    const { wrapper } = await setup(
      { decks: [deck, modern], rememberedDeckId: 'd1' },
      undefined,
      (url, init) =>
        init?.method === 'POST'
          ? json(201, {
              archetype: arch(`a${created.length}`, 'pioneer', created.shift()!),
              created: true,
            })
          : url.includes('format=pioneer')
            ? new Promise<Response>((r) => (pioneerList = r))
            : json(200, { archetypes: [arch('m1', 'modern', 'Boros Energy')] }),
    )
    const choose = async (name: string) => {
      await wrapper.get('button.mt-deck-picker').trigger('click')
      const option = wrapper.findAll('[role="option"]').find((o) => o.text().includes(name))!
      await option.trigger('click')
      await flushPromises()
    }
    const offered = async () => {
      await wrapper.get('input[role="combobox"]').setValue('')
      return wrapper.findAll('#opp-list [role="option"]').map((o) => o.text())
    }
    const createNew = async (name: string) => {
      const input = wrapper.get('input[role="combobox"]')
      await input.setValue(name)
      await input.trigger('keydown', { key: 'Enter' })
      await flushPromises()
    }
    await createNew('Rhinos')
    await choose('Murktide')
    pioneerList(json(200, { archetypes: [arch('a2', 'pioneer', 'Rhinos')] })) // late
    await flushPromises()
    expect(await offered()).toEqual(['Boros Energy'])

    await choose('Rakdos Midrange') // Pioneer's list is loaded now
    await createNew('Scapeshift')
    await wrapper.get('[aria-label="Clear opponent"]').trigger('click')
    expect(await offered()).toEqual(['Rhinos', 'Scapeshift'])
  })

  it('sends one create for two quick presses of Enter', async () => {
    const { wrapper, fetch } = await setup(
      { decks: [deck], rememberedDeckId: 'd1' },
      undefined,
      () => new Promise(() => {}),
    )
    const input = wrapper.get('input[role="combobox"]')
    await input.setValue('Rhinos')
    // Both before a render: ArrowDown reopens the list that the first Enter closed.
    void input.trigger('keydown', { key: 'Enter' })
    void input.trigger('keydown', { key: 'ArrowDown' })
    void input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(fetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
  })

  it('selects an archetype created late when nothing else was chosen', async () => {
    const { wrapper, finishCreate } = await createRhinos(true)
    expect(wrapper.find('.mt-selection').exists()).toBe(false)
    await finishCreate()
    expect(wrapper.get('.mt-selection').text()).toBe('Rhinos')
  })

  it('keeps Unknown when it was chosen while a create waited (#574)', async () => {
    const { wrapper, button, finishCreate } = await createRhinos(true)
    await button("Don't know?").trigger('click')
    await finishCreate()
    expect(wrapper.get('.mt-selection').text()).toBe('Unknown archetype')
  })

  it.each([
    ['saves', undefined],
    ['fails', () => json(500, {})],
  ])('leaves the next match alone when a create %s after a save (#574)', async (_, answer) => {
    const { wrapper, button, fetch, finishCreate } = await createRhinos(true, answer)
    await button("Don't know?").trigger('click')
    for (const r of ['Win', 'Win']) await button(r).trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    const save = fetch.mock.calls.find(([url]) => url.endsWith('/matches'))!
    expect(JSON.parse(save[1]!.body as string).opponent).toEqual({ kind: 'unknown' })
    expect(wrapper.find('.mt-selection').exists()).toBe(false)
    await finishCreate()
    expect(wrapper.find('.mt-selection').exists()).toBe(false)
    expect(wrapper.text()).not.toContain("Couldn't create the archetype")
  })

  it('keeps the typed name and explains when creating fails', async () => {
    const { wrapper, fetch } = await setup({ decks: [deck], rememberedDeckId: 'd1' })
    fetch.mockImplementation(async (url: string, init?: RequestInit) =>
      url.endsWith('/archetypes') && init?.method === 'POST'
        ? (() => {
            throw new TypeError('offline')
          })()
        : new Response(null, { status: 204 }),
    )
    const input = wrapper.get('input[role="combobox"]')
    await input.setValue('Mono Green')
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(wrapper.get('#opp-error').text()).toContain("Couldn't create the archetype")
    expect((wrapper.get('input[role="combobox"]').element as HTMLInputElement).value).toBe(
      'Mono Green',
    )
  })

  it.each([
    [
      'saves',
      () =>
        json(201, {
          archetype: { id: 'a9', format: 'pioneer', displayName: 'Mono Green', canonicalId: 'a9' },
          created: true,
        }),
    ],
    ['fails', () => json(500, {})],
  ])('ignores a create that %s after the deck changed format', async (_name, reply) => {
    const modern: Deck = { ...deck, id: 'd2', name: 'Murktide', format: 'modern' }
    const { wrapper, fetch } = await setup({
      decks: [deck, modern],
      rememberedDeckId: 'd1',
    })
    let answer!: (r: Response) => void
    fetch.mockImplementation((url: string, init?: RequestInit) =>
      url.endsWith('/archetypes') && init?.method === 'POST'
        ? new Promise<Response>((r) => (answer = r))
        : Promise.resolve(json(200, { archetypes: [] })),
    )
    const input = wrapper.get('input[role="combobox"]')
    await input.setValue('Mono Green')
    await input.trigger('keydown', { key: 'Enter' })

    await wrapper.get('button.mt-deck-picker').trigger('click')
    await wrapper
      .findAll('[role="option"]')
      .find((o) => o.text().includes('Murktide'))!
      .trigger('click')
    answer(reply())
    await flushPromises()

    expect(wrapper.find('.mt-selection').exists()).toBe(false)
    expect(wrapper.text()).not.toContain("Couldn't create the archetype")
  })

  it('asks before leaving a non-empty draft', async () => {
    const { router, button } = await setup({ decks: [deck], rememberedDeckId: 'd1' })
    await button('Win').trigger('click')
    confirm.mockReturnValue(false)
    await router.push(teamRoute('/results'))
    expect(confirm).toHaveBeenCalledWith('Leave without saving this match?')
    expect(router.currentRoute.value.path).toBe(teamRoute())
  })
})

describe('logger page: switching teams', () => {
  const TEAM_B = '00000000-0000-4000-8000-0000000000bb'
  const teams = () =>
    json(
      200,
      buildTeams({
        teams: [
          buildTeam({ teamId: TEST_TEAM_ID }),
          buildTeam({ teamId: TEAM_B, name: 'Friday Testing' }),
        ],
      }),
    )
  const discard = () => document.querySelector<HTMLDialogElement>('dialog[role="alertdialog"]')!
  const asking = () => document.querySelector('dialog[role="alertdialog"]') !== null
  const sheetButton = (text: string) =>
    [...discard().querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!

  it.each([`/t/${TEAM_B}`, `/t/${TEAM_B}/results`])(
    'asks before a started match is discarded by going to %s, and Keep logging stays',
    async (to) => {
      const { router, button } = await setup(
        { decks: [deck], rememberedDeckId: 'd1' },
        undefined,
        (url) => (url === '/api/v1/teams' ? teams() : new Response(null, { status: 204 })),
      )
      await button('Win').trigger('click')
      const navigation = router.push(to)
      await flushPromises()

      expect(discard().open).toBe(true)
      expect(discard().querySelector('h2')!.textContent).toBe('Discard this match?')
      expect(discard().querySelector('p')!.textContent!.replace(/\s+/g, ' ').trim()).toBe(
        'You started logging a match for Test Team. Switching to Friday Testing discards it.',
      )
      expect(document.activeElement?.textContent?.trim()).toBe('Keep logging')
      expect(confirm).not.toHaveBeenCalled()

      sheetButton('Keep logging').click()
      await navigation
      expect(router.currentRoute.value.params.teamId).toBe(TEST_TEAM_ID)
      expect(asking()).toBe(false)
    },
  )

  it('names the team of the latest ask when an older teams list answers last', async () => {
    const TEAM_C = '00000000-0000-4000-8000-0000000000cc'
    const lists: ((res: Response) => void)[] = []
    const { router, button } = await setup(
      { decks: [deck], rememberedDeckId: 'd1' },
      undefined,
      (url) =>
        url === '/api/v1/teams'
          ? new Promise<Response>((r) => lists.push(r))
          : new Response(null, { status: 204 }),
    )
    await button('Win').trigger('click')
    void router.push(`/t/${TEAM_B}`)
    await flushPromises()
    void router.push(`/t/${TEAM_C}`)
    await flushPromises()
    const both = json(
      200,
      buildTeams({
        teams: [
          buildTeam({ teamId: TEAM_B, name: 'Friday Testing' }),
          buildTeam({ teamId: TEAM_C, name: 'Team C' }),
        ],
      }),
    )
    lists[1]!(both.clone())
    await flushPromises()
    lists[0]!(both)
    await flushPromises()
    expect(discard().querySelector('p')!.textContent).toContain('Switching to Team C')
  })

  it('switches after Discard and switch', async () => {
    const { router, button } = await setup({ decks: [deck], rememberedDeckId: 'd1' })
    await button('Win').trigger('click')
    const navigation = router.push(`/t/${TEAM_B}`)
    await flushPromises()
    sheetButton('Discard and switch').click()
    await navigation
    expect(router.currentRoute.value.params.teamId).toBe(TEAM_B)
  })

  it('treats Escape as Keep logging', async () => {
    const { router, button } = await setup({ decks: [deck], rememberedDeckId: 'd1' })
    await button('Win').trigger('click')
    const navigation = router.push(`/t/${TEAM_B}`)
    await flushPromises()
    discard().dispatchEvent(new Event('cancel', { cancelable: true }))
    await navigation
    expect(router.currentRoute.value.params.teamId).toBe(TEST_TEAM_ID)
  })

  it('treats a native close (a second Esc) as Keep logging', async () => {
    const { router, button } = await setup({ decks: [deck], rememberedDeckId: 'd1' })
    await button('Win').trigger('click')
    const navigation = router.push(`/t/${TEAM_B}`)
    await flushPromises()
    const dialog = discard() as HTMLDialogElement
    dialog.close()
    dialog.dispatchEvent(new Event('close'))
    await navigation
    expect(router.currentRoute.value.params.teamId).toBe(TEST_TEAM_ID)
    expect(asking()).toBe(false)
  })

  it('cancelling a later "Leave without saving?" also keeps logging, and the next switch asks again', async () => {
    const { wrapper, router, button } = await setup({ decks: [deck], rememberedDeckId: 'd1' })
    await button("Don't know?").trigger('click')
    void router.push(`/t/${TEAM_B}/results`)
    await flushPromises()
    expect(asking()).toBe(true)
    confirm.mockReturnValue(false)
    await router.push('/privacy')
    await flushPromises()
    expect(asking()).toBe(false)
    expect(router.currentRoute.value.fullPath).toBe(teamRoute())
    expect(wrapper.text()).toContain('Unknown archetype')

    const second = router.push(`/t/${TEAM_B}/results`)
    await flushPromises()
    sheetButton('Discard and switch').click()
    await second
    expect(router.currentRoute.value.fullPath).toBe(`/t/${TEAM_B}/results`)
  })

  it('closes the question when a later page change stays on this logger', async () => {
    const { router, button } = await setup({ decks: [deck], rememberedDeckId: 'd1' })
    await button('Win').trigger('click')
    void router.push(`/t/${TEAM_B}`)
    await flushPromises()
    expect(asking()).toBe(true)
    await router.push(teamRoute('#main'))
    await flushPromises()
    expect(asking()).toBe(false)
    expect(confirm).not.toHaveBeenCalled()
  })

  it('switches at once with an empty draft', async () => {
    const { router } = await setup({ decks: [deck], rememberedDeckId: 'd1' })
    await router.push(`/t/${TEAM_B}/results`)
    expect(router.currentRoute.value.params.teamId).toBe(TEAM_B)
    expect(confirm).not.toHaveBeenCalled()
  })

  it('lets a save in flight finish first, then switches without asking once it saved', async () => {
    let answer!: (res: Response) => void
    const { wrapper, router, button } = await setup(
      { decks: [deck], rememberedDeckId: 'd1' },
      () => new Promise<Response>((r) => (answer = r)),
    )
    await button("Don't know?").trigger('click')
    await button('Win').trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    const navigation = router.push(`/t/${TEAM_B}`)
    await flushPromises()
    expect(router.currentRoute.value.params.teamId).toBe(TEST_TEAM_ID)
    expect(asking()).toBe(false)

    answer(json(201, savedMatch))
    await navigation
    expect(router.currentRoute.value.params.teamId).toBe(TEAM_B)
    expect(asking()).toBe(false)
  })

  it('asks nothing after a failed save when "Leave without saving?" was cancelled meanwhile', async () => {
    let answer!: (res: Response) => void
    const { wrapper, router, button } = await setup(
      { decks: [deck], rememberedDeckId: 'd1' },
      () => new Promise<Response>((r) => (answer = r)),
    )
    await button("Don't know?").trigger('click')
    await button('Win').trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    void router.push(`/t/${TEAM_B}`)
    await flushPromises()
    confirm.mockReturnValue(false)
    await router.push('/privacy')

    answer(json(500, { error: { code: 'internal', message: 'x', requestId: 'r' } }))
    await flushPromises()
    expect(wrapper.text()).toContain("Couldn't save the match")
    expect(asking()).toBe(false)
  })

  describe('a save that fails while a switch waits for it (#822)', () => {
    async function failedSave(meanwhile: (router: Router) => unknown = () => undefined) {
      let answer!: (res: Response) => void
      const page = await setup(
        { decks: [deck], rememberedDeckId: 'd1' },
        () => new Promise<Response>((r) => (answer = r)),
      )
      await page.button("Don't know?").trigger('click')
      await page.button('Win').trigger('click')
      await page.wrapper.get('form').trigger('submit')
      const navigation = page.router.push(`/t/${TEAM_B}`)
      await flushPromises()
      await meanwhile(page.router)
      answer(json(500, { error: { code: 'internal', message: 'x', requestId: 'r' } }))
      await flushPromises()
      expect(page.wrapper.text()).toContain("Couldn't save the match")
      return { ...page, navigation }
    }

    it('still asks, and Discard and switch works', async () => {
      const { router, navigation } = await failedSave()
      expect(asking()).toBe(true)
      sheetButton('Discard and switch').click()
      await navigation
      expect(router.currentRoute.value.fullPath).toBe(`/t/${TEAM_B}`)
    })

    it('asks nothing when "Log" was tapped meanwhile, which runs no page guard, and the next switch asks once', async () => {
      const { wrapper, router } = await failedSave((r) => r.push(teamRoute()))
      expect(asking()).toBe(false)
      expect(router.currentRoute.value.fullPath).toBe(teamRoute())
      expect(wrapper.text()).toContain('Unknown archetype')

      const second = router.push(`/t/${TEAM_B}`)
      await flushPromises()
      sheetButton('Discard and switch').click()
      await second
      expect(router.currentRoute.value.fullPath).toBe(`/t/${TEAM_B}`)
      expect(asking()).toBe(false)
    })
  })

  it("replaces the open question when a newer switch goes to the other team's results", async () => {
    const { router, button } = await setup({ decks: [deck], rememberedDeckId: 'd1' })
    await button('Win').trigger('click')
    const replaced = vi.fn()
    void router.push(`/t/${TEAM_B}`).then(replaced)
    await flushPromises()
    expect(asking()).toBe(true)
    const newest = router.push(`/t/${TEAM_B}/results`)
    await flushPromises()
    expect(replaced).toHaveBeenCalled()
    expect(document.querySelectorAll('dialog[role="alertdialog"]')).toHaveLength(1)
    expect(discard().open).toBe(true)
    sheetButton('Discard and switch').click()
    await newest
    expect(router.currentRoute.value.fullPath).toBe(`/t/${TEAM_B}/results`)
    expect(asking()).toBe(false)
  })
})

describe('logger page: teammate opponent (#421)', () => {
  const member = (membershipId: string, displayName: string, over = {}) => ({
    membershipId,
    displayName,
    role: 'member',
    status: 'active',
    removedAt: null,
    isSelf: false,
    ...over,
  })
  const roster = {
    members: [
      member('p4', 'Sam Okafor'),
      member(bootstrapFixture.viewer.membershipId, 'Sam', { isSelf: true }),
      member('p3', 'Jordan Lee', { status: 'removed', removedAt: '2026-12-01T00:00:00Z' }),
      member('p2', 'Priya Nair'),
    ],
  }
  const members = (url: string) =>
    url.endsWith('/members') ? json(200, roster) : new Response(null, { status: 204 })
  const sentMatches = (fetch: { mock: { calls: [string, (RequestInit | undefined)?][] } }) =>
    fetch.mock.calls
      .filter(([u]) => u.endsWith('/matches'))
      .map(([, init]) => JSON.parse(String(init!.body)) as Record<string, unknown>)

  it('keeps a routine log as before: no roster request and no opponentMember', async () => {
    const { wrapper, button, fetch } = await setup({ decks: [deck], rememberedDeckId: 'd1' })
    expect(button('Opponent was a teammate').text()).toBe('Opponent was a teammate (optional)')
    await button("Don't know?").trigger('click')
    for (const r of ['Win', 'Win']) await button(r).trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(fetch.mock.calls.some(([u]) => u.endsWith('/members'))).toBe(false)
    expect(sentMatches(fetch)[0]).not.toHaveProperty('opponentMember')
  })

  it('lists active teammates A–Z without you, sends the choice, names it when saved, then clears it', async () => {
    const priya = { membershipId: 'p2', displayName: 'Priya Nair' }
    const { wrapper, button, fetch } = await setup(
      { decks: [deck], rememberedDeckId: 'd1' },
      () => json(201, buildMatch({ opponentMember: priya })),
      members,
    )
    await button('Opponent was a teammate').trigger('click')
    await flushPromises()
    const names = wrapper.findAll('[aria-label="Teammates"] [role="option"]')
    expect(names.map((o) => o.text())).toEqual(['Priya Nair', 'Sam Okafor'])
    await names[0]!.trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="group"][aria-labelledby="teammate-label"]').text()).toContain(
      'Priya Nair',
    )
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Clear teammate opponent')

    await button("Don't know?").trigger('click')
    for (const r of ['Win', 'Win']) await button(r).trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(sentMatches(fetch)[0]!.opponentMember).toBe('p2')
    expect(wrapper.get('form > [role="status"]').text()).toContain(
      'Rakdos Midrange · Pioneer · against teammate Priya Nair',
    )
    expect(wrapper.find('#teammate-label').exists()).toBe(false)
    expect(button('Opponent was a teammate').exists()).toBe(true)
  })

  it('shows a server teammate error on the chip, with the mockup alert, focused on Clear', async () => {
    const { wrapper, button } = await setup(
      { decks: [deck], rememberedDeckId: 'd1' },
      () =>
        json(422, {
          error: {
            code: 'validation_failed',
            message: 'x',
            requestId: 'r',
            fieldErrors: { opponentMember: [{ code: 'opponent_member_invalid', message: 'x' }] },
          },
        }),
      members,
    )
    await button('Opponent was a teammate').trigger('click')
    await flushPromises()
    await wrapper
      .findAll('[role="option"]')
      .find((o) => o.text() === 'Sam Okafor')!
      .trigger('click')
    await button("Don't know?").trigger('click')
    for (const r of ['Win', 'Win']) await button(r).trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toBe(
      "Couldn't save the matchYour entry is still here. Check the teammate opponent, then save again.",
    )
    expect(wrapper.get('#teammate-error').text()).toBe(
      "Sam Okafor isn't on the team any more. Clear this, or choose another teammate.",
    )
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Clear teammate opponent')
    // The entry is kept, teammate included.
    expect(wrapper.get('.mt-selection.mt-input--invalid').text()).toContain('Sam Okafor')
  })

  it('names the teammate first when a detail is refused too', async () => {
    const { wrapper, button } = await setup(
      { decks: [deck], rememberedDeckId: 'd1', flags: { matchDetails: true } },
      refuse({
        platform: [{ code: 'invalid_value', message: 'x' }],
        opponentMember: [{ code: 'opponent_member_invalid', message: 'x' }],
      }),
      members,
    )
    await button('Opponent was a teammate').trigger('click')
    await flushPromises()
    await wrapper.get('[aria-label="Teammates"] [role="option"]').trigger('click')
    await button('Add details').trigger('click')
    await button('Paper').trigger('click')
    await button("Don't know?").trigger('click')
    for (const r of ['Win', 'Win']) await button(r).trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.find('#details-platform-error').exists()).toBe(true)
    expect(wrapper.get('[role="alert"]').text()).toContain(
      'Check the teammate opponent, then save again.',
    )
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Clear teammate opponent')
  })

  it.each([
    ['opponent_member_self', 'Choose a teammate other than yourself.'],
    ['invalid_type', 'Check this field and try again.'],
  ])('shows other teammate errors (%s) in fixed or server-written text', async (code, text) => {
    const { wrapper, button } = await setup(
      { decks: [deck], rememberedDeckId: 'd1' },
      () =>
        json(422, {
          error: {
            code: 'validation_failed',
            message: 'x',
            requestId: 'r',
            fieldErrors: {
              opponentMember: [{ code, message: 'Choose a teammate other than yourself.' }],
            },
          },
        }),
      members,
    )
    await button('Opponent was a teammate').trigger('click')
    await flushPromises()
    await wrapper.get('[aria-label="Teammates"] [role="option"]').trigger('click')
    await button("Don't know?").trigger('click')
    for (const r of ['Win', 'Win']) await button(r).trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('#teammate-error').text()).toBe(text)
  })
})

describe('logger page: optional details (#550)', () => {
  const ALL = {
    platform: 'magic_online',
    playContext: 'league_or_ladder',
    playDraw: 'play',
  } as const
  const FIELDS = Object.keys(ALL)
  type Logger = Awaited<ReturnType<typeof setup>>
  const open = (onSave?: () => Response | Promise<Response>, matchDetails = true) =>
    setup({ decks: [deck], rememberedDeckId: 'd1', flags: { matchDetails } }, onSave)
  const unavailable = () =>
    json(503, { error: { code: 'unavailable', message: 'x', requestId: 'r' } })

  const radio = ({ wrapper }: Logger, name: string) =>
    wrapper.findAll('#details-panel [role="radio"]').find((r) => r.text() === name)!
  const checked = ({ wrapper }: Logger) =>
    wrapper.findAll('#details-panel [aria-checked="true"]').map((r) => r.text())
  const chip = ({ wrapper }: Logger) => wrapper.find('.md-chip__open')
  async function choose(page: Logger, ...names: string[]) {
    if (!page.wrapper.find('#details-panel [role="radio"]').exists())
      await page.button('Add details').trigger('click')
    for (const name of names) await radio(page, name).trigger('click')
  }
  const chooseAll = (page: Logger) =>
    choose(page, 'Magic Online', 'League or ladder', 'On the play')
  async function save({ wrapper }: Logger) {
    await wrapper.get('form').trigger('submit')
    await flushPromises()
  }
  async function logMatch(page: Logger) {
    await page.button("Don't know?").trigger('click')
    for (const r of ['Win', 'Win']) await page.button(r).trigger('click')
    await save(page)
  }
  const sent = ({ fetch }: Logger) =>
    fetch.mock.calls
      .filter(([u]) => u.endsWith('/matches'))
      .map(([, init]) => JSON.parse(String(init!.body)) as Record<string, unknown>)

  it('with the flag off, has no details in the page or the request', async () => {
    const page = await open(undefined, false)
    expect(page.wrapper.html()).not.toMatch(/details-|Add details/)
    await logMatch(page)
    for (const field of FIELDS) expect(sent(page)[0]).not.toHaveProperty(field)
  })

  it('starts closed between the teammate choice and the note, and an untouched save sends none', async () => {
    const page = await open()
    const toggles = page.wrapper.findAll('.mt-disclosure')
    expect(toggles.map((t) => t.text())).toEqual([
      'Opponent was a teammate (optional)',
      'Add details (optional)',
      'Add note (optional)',
    ])
    expect(toggles[1]!.attributes('aria-expanded')).toBe('false')
    await toggles[1]!.trigger('click')
    expect(toggles[1]!.attributes('aria-expanded')).toBe('true')
    expect(checked(page)).toEqual(['Not set', 'Not set', 'Not set'])
    await logMatch(page)
    for (const field of FIELDS) expect(sent(page)[0]).not.toHaveProperty(field)
  })

  it('sends the three values, names them when saved, then closes and clears play or draw', async () => {
    const page = await open(() => json(201, buildMatch(ALL)))
    await chooseAll(page)
    await logMatch(page)
    expect(sent(page)[0]).toMatchObject(ALL)
    expect(page.wrapper.get('form > [role="status"]').text()).toContain(
      'Rakdos Midrange · Pioneer · Magic Online · League or ladder · On the play',
    )
    expect(page.wrapper.find('#details-panel [role="radio"]').exists()).toBe(false)
    await logMatch(page)
    expect(sent(page)[1]).not.toHaveProperty('playDraw')
  })

  it('sends only what is set, and "Not set" takes a value back', async () => {
    const page = await open()
    await chooseAll(page)
    const [platform, , playDraw] = page.wrapper.findAll('#details-panel [data-value=""]')
    await platform!.trigger('click')
    await playDraw!.trigger('click')
    await logMatch(page)
    expect(sent(page)[0]).toMatchObject({ playContext: 'league_or_ladder' })
    expect(sent(page)[0]).not.toHaveProperty('platform')
    expect(sent(page)[0]).not.toHaveProperty('playDraw')
  })

  it('closed, lists the values on a chip that opens the section; the cross clears all three', async () => {
    const page = await open()
    await chooseAll(page)
    await page.button('Details').trigger('click')
    await flushPromises()
    expect(chip(page).text()).toBe('Change details: Magic Online, League or ladder, On the play')
    expect(document.activeElement).toBe(chip(page).element)
    await chip(page).trigger('click')
    await flushPromises()
    expect(checked(page)).toEqual(['Magic Online', 'League or ladder', 'On the play'])
    expect(document.activeElement).toBe(page.button('Details').element)
    await page.button('Details').trigger('click')
    await page.wrapper.get('[aria-label="Clear details"]').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(page.button('Add details').element)
    await page.button('Add details').trigger('click')
    expect(checked(page)).toEqual(['Not set', 'Not set', 'Not set'])
  })

  it('moves the choice and focus with the arrow keys, with one tab stop per group', async () => {
    const page = await open()
    await choose(page)
    const group = page.wrapper.get('#details-panel [role="radiogroup"]')
    await group.trigger('keydown', { key: 'ArrowRight' })
    expect(checked(page)[0]).toBe('Paper')
    expect(document.activeElement).toBe(radio(page, 'Paper').element)
    await group.trigger('keydown', { key: 'ArrowLeft' })
    await group.trigger('keydown', { key: 'ArrowLeft' })
    expect(checked(page)[0]).toBe('Magic Arena')
    expect(group.findAll('[tabindex="0"]')).toHaveLength(1)
  })

  it("makes each group's chosen option its tab stop", async () => {
    const page = await open()
    await chooseAll(page)
    const stops = page.wrapper.findAll('#details-panel [tabindex="0"]')
    expect(stops.map((s) => s.text())).toEqual(['Magic Online', 'League or ladder', 'On the play'])
  })

  it('keeps the details for Match only, another deck, and another opponent', async () => {
    const modern: Deck = { ...deck, id: 'd2', name: 'Energy', format: 'modern' }
    const page = await setup({
      decks: [deck, modern],
      rememberedDeckId: 'd1',
      flags: { matchDetails: true },
    })
    await chooseAll(page)
    await page.button("Don't know?").trigger('click')
    await page.wrapper.get('[aria-label="Clear opponent"]').trigger('click')
    await page.wrapper.get('.mt-deck-picker').trigger('click')
    await page.wrapper
      .findAll('[role="option"]')
      .find((o) => o.text().startsWith('Energy'))!
      .trigger('click')
    await page.button("Don't know?").trigger('click')
    await page.button('Match only').trigger('click')
    expect(checked(page)).toEqual(['Magic Online', 'League or ladder', 'On the play'])
    await page.button('Win').trigger('click')
    await save(page)
    expect(sent(page)[0]).toMatchObject({ deckId: 'd2', result: { mode: 'match_only' }, ...ALL })
  })

  it.each([true, false])(
    'after a failed save keeps every value, and open stays %s',
    async (stay) => {
      const page = await open(unavailable)
      await chooseAll(page)
      if (!stay) await page.button('Details').trigger('click')
      await logMatch(page)
      expect(page.wrapper.find('#details-panel [role="radio"]').exists()).toBe(stay)
      expect(chip(page).exists()).toBe(!stay)
      await save(page)
      expect(sent(page)[1]).toEqual(sent(page)[0])
      expect(sent(page)[1]).toMatchObject(ALL)
    },
  )

  it.each([
    ['platform', 'Magic Online'],
    ['playContext', 'League or ladder'],
    ['playDraw', 'On the play'],
  ])(
    'a refused %s opens the section, shows under its group, and focuses its choice',
    async (field, label) => {
      const page = await open(refuse({ [field]: [{ code: 'invalid_value', message: 'raw' }] }))
      await chooseAll(page)
      await page.button('Details').trigger('click')
      await logMatch(page)
      expect(page.wrapper.get('[role="alert"]').text()).toContain(
        'Your entry is still here. Check the details, then save again.',
      )
      expect(page.wrapper.get(`#details-${field}-error`).text()).toBe(
        'Check this field and try again.',
      )
      expect(page.wrapper.findAll('#details-panel [aria-invalid="true"]')).toHaveLength(1)
      expect(document.activeElement).toBe(radio(page, label).element)
      await page.wrapper
        .get(`[aria-labelledby="details-${field}-label"] [data-value=""]`)
        .trigger('click')
      expect(page.wrapper.find(`#details-${field}-error`).exists()).toBe(false)
    },
  )

  it("choosing one detail keeps the other details' errors", async () => {
    const refused = [{ code: 'invalid_value', message: 'raw' }]
    const page = await open(refuse({ platform: refused, playContext: refused, playDraw: refused }))
    await chooseAll(page)
    await logMatch(page)
    await choose(page, 'Paper')
    const errors = FIELDS.map((f) => page.wrapper.find(`#details-${f}-error`).exists())
    expect(errors).toEqual([false, true, true])
  })

  it('counts a chosen detail as unsaved, but not an opened section', async () => {
    const page = await open()
    await choose(page)
    await page.router.push(teamRoute('/results'))
    expect(confirm).not.toHaveBeenCalled()
    await page.router.push(teamRoute())
    await flushPromises()
    await choose(page, 'Paper')
    confirm.mockReturnValue(false)
    await page.router.push(teamRoute('/results'))
    expect(confirm).toHaveBeenCalledOnce()
    expect(page.router.currentRoute.value.name).toBe('logger')
  })

  describe('switched off before the save (#705)', () => {
    /** Refuses the first save, which names details; `retry` answers one without them. */
    async function logRefused(retry?: () => Response) {
      const page = await open(retry)
      const base = page.fetch.getMockImplementation()!
      page.fetch.mockImplementation(async (url, init) => {
        if (url.endsWith('/bootstrap'))
          return json(200, buildBootstrap({ decks: [deck], rememberedDeckId: 'd1' }))
        if (url.endsWith('/matches') && FIELDS.some((f) => f in JSON.parse(String(init!.body))))
          return json(404, { error: { code: 'not_found', message: 'x', requestId: 'r' } })
        return base(url, init)
      })
      await chooseAll(page)
      await logMatch(page)
      return page
    }

    it('keeps the entry, and saves it without the details on the next try', async () => {
      const page = await logRefused()
      const alert = page.wrapper.get('[role="alert"]').text()
      expect(alert).toContain("Couldn't save the match")
      expect(alert).toContain(
        "Your entry is still here, except the details, which can't be saved right now. Try again to save the rest.",
      )
      expect(page.wrapper.text()).toContain('Unknown archetype')
      await save(page)
      expect(sent(page)).toHaveLength(2)
      expect(sent(page)[1]).toMatchObject({
        deckId: 'd1',
        opponent: { kind: 'unknown' },
        result: { mode: 'games', games: ['W', 'W'] },
      })
      for (const field of FIELDS) expect(sent(page)[1]).not.toHaveProperty(field)
      expect(page.wrapper.get('form > [role="status"]').text()).toContain('Saved: Win')
    })

    it('blames the details only for the save that dropped them', async () => {
      const page = await logRefused(unavailable)
      await save(page)
      expect(sent(page)).toHaveLength(2)
      expect(page.wrapper.get('[role="alert"]').text()).toContain(
        'Your entry is still here. Try again. If it keeps failing, reload the page.',
      )
    })

    it("leaves without asking when only the details it can't show are left", async () => {
      const page = await logRefused()
      await page.wrapper.get('[aria-label="Clear opponent"]').trigger('click')
      for (const game of [2, 1]) await page.button(`Undo game ${game}`).trigger('click')
      await page.router.push(teamRoute('/results'))
      expect(confirm).not.toHaveBeenCalled()
      expect(page.router.currentRoute.value.name).toBe('results')
    })
  })

  describe('carried over from the last match (#678)', () => {
    const HOUR = 60 * 60 * 1000
    const KEY = `mt:last-details:${bootstrapFixture.viewer.membershipId}`
    const CARRIED = 'Change details: Magic Online, League or ladder Same as your last match'
    const LINE = 'Platform and play context are the same as your last match.'
    const stored = () => JSON.parse(localStorage.getItem(KEY) ?? 'null') as object | null
    /** Opens the logger with a match saved `ago` milliseconds earlier. */
    const openAfter = (
      ago: number,
      { on = true, onSave = () => json(201, buildMatch(ALL)), key = KEY } = {},
    ) =>
      setup(
        { decks: [deck], rememberedDeckId: 'd1', flags: { matchDetails: on } },
        onSave,
        undefined,
        () =>
          localStorage.setItem(
            key,
            JSON.stringify({
              platform: ALL.platform,
              playContext: ALL.playContext,
              savedAt: Date.now() - ago,
            }),
          ),
      )
    /** Whether closing the tab would ask "Leave site?". */
    const asksToLeave = () => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }

    it('shows them on the chip and at the top of the open section, and sends them', async () => {
      const page = await open(() => json(201, buildMatch(ALL)))
      await chooseAll(page)
      await logMatch(page)
      expect(chip(page).text()).toBe(CARRIED)
      expect(page.wrapper.get('form > [role="status"]').text()).toContain('Saved: Win')
      await chip(page).trigger('click')
      expect(page.wrapper.get('#details-panel > :first-child').text()).toContain(LINE)
      expect(checked(page)).toEqual(['Magic Online', 'League or ladder', 'Not set'])
      await logMatch(page)
      expect(sent(page)[1]).toMatchObject({ platform: ALL.platform, playContext: ALL.playContext })
      expect(sent(page)[1]).not.toHaveProperty('playDraw')
    })

    it('carries nothing after a match that had neither, even if an earlier one did', async () => {
      const page = await openAfter(HOUR, {
        onSave: () => json(201, buildMatch({ playDraw: 'play' })),
      })
      await page.wrapper.get('[aria-label="Clear details"]').trigger('click')
      await logMatch(page)
      expect(chip(page).exists()).toBe(false)
      await page.button('Add details').trigger('click')
      expect(page.wrapper.get('#details-panel').text()).not.toContain(LINE)
      expect(checked(page)).toEqual(['Not set', 'Not set', 'Not set'])
      expect(stored()).toMatchObject({ platform: null, playContext: null })
    })

    it.each([
      ['just under', true, 12 * HOUR - 1000],
      ['just over', false, 12 * HOUR + 1000],
    ])('on opening the logger %s 12 hours later, carries over: %s', async (_when, carries, ago) => {
      const page = await openAfter(ago)
      expect(chip(page).exists()).toBe(carries)
      if (carries) expect(chip(page).text()).toBe(CARRIED)
    })

    it.each([
      ['just under', true, 12 * HOUR - 1000],
      ['just over', false, 12 * HOUR + 1000],
    ])(
      'in a tab left open, a match started %s 12 hours later carries over: %s',
      async (_when, carries, wait) => {
        const page = await openAfter(0)
        const now = Date.now()
        vi.spyOn(Date, 'now').mockReturnValue(now + wait)
        await page.button("Don't know?").trigger('click')
        await flushPromises()
        expect(chip(page).exists()).toBe(carries)
        await page.wrapper.get('[aria-controls="details-panel"]').trigger('click')
        expect(page.wrapper.get('#details-panel').text().includes(LINE)).toBe(carries)
      },
    )

    it('in a tab left open past 12 hours, changing a detail first keeps only that one', async () => {
      const page = await openAfter(0)
      await chip(page).trigger('click')
      const now = Date.now()
      vi.spyOn(Date, 'now').mockReturnValue(now + 12 * HOUR + 1000)
      await radio(page, 'On the draw').trigger('click')
      expect(checked(page)).toEqual(['Not set', 'Not set', 'On the draw'])
      await logMatch(page)
      expect(sent(page)[0]).toMatchObject({ playDraw: 'draw' })
      expect(sent(page)[0]).not.toHaveProperty('platform')
      expect(sent(page)[0]).not.toHaveProperty('playContext')
    })

    it('keeps them for a match started before the 12 hours were up and saved after', async () => {
      const page = await openAfter(0)
      await page.button("Don't know?").trigger('click')
      const now = Date.now()
      vi.spyOn(Date, 'now').mockReturnValue(now + 12 * HOUR + 1000)
      for (const r of ['Win', 'Win']) await page.button(r).trigger('click')
      expect(chip(page).text()).toBe(CARRIED)
      await save(page)
      expect(sent(page)[0]).toMatchObject({ platform: ALL.platform, playContext: ALL.playContext })
    })

    it('stops saying so once a detail changes, but not when the same one is chosen again', async () => {
      const page = await openAfter(HOUR)
      await chip(page).trigger('click')
      await radio(page, 'Magic Online').trigger('click')
      expect(page.wrapper.get('#details-panel').text()).toContain(LINE)
      await radio(page, 'On the draw').trigger('click')
      expect(page.wrapper.get('#details-panel').text()).not.toContain(LINE)
      await page.button('Details').trigger('click')
      expect(chip(page).text()).toBe('Change details: Magic Online, League or ladder, On the draw')
    })

    it('does not count as an unsaved match until a detail changes', async () => {
      const page = await openAfter(HOUR)
      expect(asksToLeave()).toBe(false)
      await chip(page).trigger('click')
      await radio(page, 'Paper').trigger('click')
      expect(asksToLeave()).toBe(true)
    })

    it('keeps them, still marked, after a failed save, and remembers nothing new', async () => {
      const page = await openAfter(HOUR, { onSave: unavailable })
      const before = stored()
      await logMatch(page)
      expect(chip(page).text()).toBe(CARRIED)
      expect(stored()).toEqual(before)
    })

    it("ignores another membership's, and stored text it can't read", async () => {
      const other = await openAfter(HOUR, { key: 'mt:last-details:someone-else' })
      expect(chip(other).exists()).toBe(false)
      other.wrapper.unmount()
      const broken = await setup(
        { decks: [deck], rememberedDeckId: 'd1', flags: { matchDetails: true } },
        undefined,
        undefined,
        () => localStorage.setItem(KEY, '{"platform":"webcam"'),
      )
      expect(chip(broken).exists()).toBe(false)
      expect(broken.wrapper.text()).toContain('Log a match')
    })

    it.each([
      ['platform', { platform: 'webcam', playContext: null }],
      ['play context', { platform: null, playContext: 'kitchen_table' }],
    ])('ignores a stored %s that is not on the list', async (_which, values) => {
      const page = await setup(
        { decks: [deck], rememberedDeckId: 'd1', flags: { matchDetails: true } },
        undefined,
        undefined,
        () => localStorage.setItem(KEY, JSON.stringify({ ...values, savedAt: Date.now() })),
      )
      expect(chip(page).exists()).toBe(false)
      await logMatch(page)
      for (const field of FIELDS) expect(sent(page)[0]).not.toHaveProperty(field)
    })

    it('forgets them at sign-out', async () => {
      await openAfter(HOUR)
      expect(stored()).not.toBeNull()
      clearPrivateState('unauthenticated')
      expect(stored()).toBeNull()
    })

    it('with the flag off, reads, sends and remembers nothing', async () => {
      const page = await openAfter(HOUR, { on: false })
      const before = stored()
      expect(page.wrapper.html()).not.toMatch(/details-|Same as your last match/)
      await logMatch(page)
      for (const field of FIELDS) expect(sent(page)[0]).not.toHaveProperty(field)
      expect(stored()).toEqual(before)
    })

    it('drops them, unsent, when the flag goes off while the logger is open', async () => {
      const page = await openAfter(HOUR)
      const answer = page.fetch.getMockImplementation()!
      page.fetch.mockImplementation(async (url, init) =>
        url.endsWith('/bootstrap')
          ? json(200, buildBootstrap({ decks: [deck], rememberedDeckId: 'd1' }))
          : answer(url, init),
      )
      await refreshSession()
      await flushPromises()
      await logMatch(page)
      expect(sent(page)).toHaveLength(1)
      for (const field of FIELDS) expect(sent(page)[0]).not.toHaveProperty(field)
    })
  })
})

// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import App from '../../../src/App.vue'
import { useSession } from '../../../src/composables/useSession'
import { createAppRouter } from '../../../src/router'
import { installSessionGuards } from '../../../src/router/guards'
import { bootstrapFixture, readySession, teamRoute } from './session-fixture'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const renamed = (displayName: string) => json(200, { ...bootstrapFixture.viewer, displayName })

/** Signed in as Sam on the logger; `/me/name` answers with `answer`, everything else 503. */
async function mountShell(answer: (init?: RequestInit) => Response | Promise<Response>) {
  await readySession()
  const fetch = vi.fn(async (url: string, init?: RequestInit) =>
    url.endsWith('/me/name') ? answer(init) : new Response(null, { status: 503 }),
  )
  vi.stubGlobal('fetch', fetch)
  const router = createAppRouter(createMemoryHistory())
  installSessionGuards(router)
  await router.push(teamRoute())
  const wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body })
  const renames = () =>
    fetch.mock.calls
      .filter(([u]) => u.endsWith('/me/name'))
      .map(([, i]) => JSON.parse(String(i!.body)) as unknown)
  return { wrapper, router, renames }
}
type Wrapper = Awaited<ReturnType<typeof mountShell>>['wrapper']

const sidebarEntry = (w: Wrapper) => w.get('.sidebar__footer .name-entry')
const field = (w: Wrapper) => w.get('#member-name')
const buttonIn = (w: Wrapper, text: string) =>
  w
    .get('dialog')
    .findAll('button')
    .find((b) => b.text() === text)!
async function save(w: Wrapper, name: string) {
  await field(w).setValue(name)
  await w.get('dialog form').trigger('submit')
  await flushPromises()
}

afterEach(() => {
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('"Your name"', () => {
  it('opens prefilled with the text selected, saves once, and updates the name everywhere', async () => {
    let answer!: (r: Response) => void
    const { wrapper, renames } = await mountShell(() => new Promise<Response>((r) => (answer = r)))
    await sidebarEntry(wrapper).trigger('click')
    const input = field(wrapper).element as HTMLInputElement
    expect(wrapper.get('dialog').attributes('aria-labelledby')).toBe('name-sheet-title')
    expect(input.value).toBe('Sam')
    expect(field(wrapper).attributes('aria-describedby')).toBe('member-name-help')
    expect(wrapper.get('#member-name-help').text()).toBe(
      "Teammates see this on matches and results. Up to 40 characters. Don't include other personal details.",
    )
    expect(document.activeElement).toBe(input)
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(3)

    await save(wrapper, '  Mina T. ')
    expect(buttonIn(wrapper, 'Saving…').attributes('aria-busy')).toBe('true')
    expect(buttonIn(wrapper, 'Cancel').attributes('aria-disabled')).toBe('true')
    expect(wrapper.get('.ns-fields').attributes('inert')).toBeDefined()
    await wrapper.get('dialog form').trigger('submit') // a repeat press while pending
    await buttonIn(wrapper, 'Cancel').trigger('click')
    expect(renames()).toEqual([{ displayName: 'Mina T.' }])
    expect(wrapper.find('dialog').exists()).toBe(true)

    answer(renamed('Mina T.'))
    await flushPromises()
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(useSession().bootstrap.value?.viewer.displayName).toBe('Mina T.')
    expect(sidebarEntry(wrapper).text()).toBe('Your nameMina T.')
    expect(document.activeElement).toBe(sidebarEntry(wrapper).element)
    const saved = wrapper.get('main [aria-live] .name-saved')
    expect(saved.text()).toContain('Name saved')
    expect(saved.text()).toContain('Teammates now see you as Mina T.')
  })

  it('opens from More on mobile, closing the menu, and returns focus to the More tab', async () => {
    const { wrapper, renames } = await mountShell(() => renamed('Sam'))
    const more = wrapper.get('button[aria-controls="more-menu"]')
    await more.trigger('click')
    await wrapper.get('#more-menu .name-entry').trigger('click')
    expect(wrapper.find('#more-menu').exists()).toBe(false)
    expect(wrapper.find('#member-name').exists()).toBe(true)

    await buttonIn(wrapper, 'Cancel').trigger('click')
    await flushPromises()
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(document.activeElement).toBe(more.element)
    expect(renames()).toEqual([])
  })

  it.each([
    ['', 'Enter your name.'],
    ['   ', 'Enter your name.'],
    ['x'.repeat(41), 'Use 40 characters or fewer.'],
  ])('checks %j on Save without sending it', async (name, message) => {
    const { wrapper, renames } = await mountShell(() => renamed(name))
    await sidebarEntry(wrapper).trigger('click')
    await save(wrapper, name)
    expect(wrapper.get('#member-name-error').text()).toBe(message)
    expect(field(wrapper).attributes('aria-invalid')).toBe('true')
    expect(field(wrapper).attributes('aria-describedby')).toBe('member-name-error member-name-help')
    expect(document.activeElement).toBe(field(wrapper).element)
    expect(renames()).toEqual([])
  })

  it('closes without a request when the name is unchanged', async () => {
    const { wrapper, renames } = await mountShell(() => renamed('Sam'))
    await sidebarEntry(wrapper).trigger('click')
    await save(wrapper, ' Sam ')
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(wrapper.find('.name-saved').exists()).toBe(false)
    expect(renames()).toEqual([])
  })

  it('shows a 422 validator name error from the server on the field as fixed text', async () => {
    const { wrapper } = await mountShell(() =>
      json(422, {
        error: {
          code: 'validation_failed',
          message: 'x',
          requestId: 'r',
          fieldErrors: { displayName: [{ code: 'custom', message: 'Pick another name.' }] },
        },
      }),
    )
    await sidebarEntry(wrapper).trigger('click')
    await save(wrapper, 'Mina')
    expect(wrapper.get('#member-name-error').text()).toBe('Check this field and try again.')
    expect(document.activeElement).toBe(field(wrapper).element)
    expect(wrapper.get('dialog').find('[role="alert"]').exists()).toBe(false)
  })

  it('keeps the typed name after a network error and offers Try again', async () => {
    let up = false
    const { wrapper, renames } = await mountShell(() =>
      up ? renamed('Mina') : Promise.reject(new TypeError('offline')),
    )
    await sidebarEntry(wrapper).trigger('click')
    await save(wrapper, 'Mina')
    expect(wrapper.get('dialog [role="alert"]').text()).toContain("Couldn't save your name")
    expect((field(wrapper).element as HTMLInputElement).value).toBe('Mina')
    expect(useSession().bootstrap.value?.viewer.displayName).toBe('Sam')

    up = true
    expect(buttonIn(wrapper, 'Try again').attributes('type')).toBe('submit')
    await wrapper.get('dialog form').trigger('submit')
    await flushPromises()
    expect(renames()).toEqual([{ displayName: 'Mina' }, { displayName: 'Mina' }])
    expect(sidebarEntry(wrapper).text()).toBe('Your nameMina')
  })

  it('ignores Esc while saving, then closes on Esc once it is done', async () => {
    let answer!: (r: Response) => void
    const { wrapper } = await mountShell(() => new Promise<Response>((r) => (answer = r)))
    await sidebarEntry(wrapper).trigger('click')
    await save(wrapper, 'Mina')
    await wrapper.get('dialog').trigger('cancel')
    expect(wrapper.find('dialog').exists()).toBe(true)
    answer(json(503, { error: { code: 'unavailable', message: 'x', requestId: 'r' } }))
    await flushPromises()
    await wrapper.get('dialog').trigger('cancel')
    expect(wrapper.find('dialog').exists()).toBe(false)
  })

  it('reopens on a native close while saving, and closes on a backdrop click only when idle', async () => {
    let answer!: (r: Response) => void
    const { wrapper, renames } = await mountShell(() => new Promise<Response>((r) => (answer = r)))
    await sidebarEntry(wrapper).trigger('click')
    const dialog = wrapper.get('dialog')
    await save(wrapper, 'Mina')
    // A second Esc can close a native dialog even though cancel was prevented.
    ;(dialog.element as HTMLDialogElement).close()
    await dialog.trigger('close')
    expect((dialog.element as HTMLDialogElement).open).toBe(true)
    await dialog.trigger('pointerdown')
    await dialog.trigger('click')
    expect(wrapper.find('dialog').exists()).toBe(true)
    expect(renames()).toEqual([{ displayName: 'Mina' }])

    answer(json(503, { error: { code: 'unavailable', message: 'x', requestId: 'r' } }))
    await flushPromises()
    await wrapper.get('dialog .ns-form').trigger('pointerdown') // a press that starts inside
    await wrapper.get('dialog').trigger('click')
    expect(wrapper.find('dialog').exists()).toBe(true)
    await wrapper.get('dialog').trigger('pointerdown')
    await wrapper.get('dialog').trigger('click')
    expect(wrapper.find('dialog').exists()).toBe(false)
  })

  it('leaves a removed access to the app-wide handler, without a save error', async () => {
    const { wrapper, router } = await mountShell(() =>
      json(403, { error: { code: 'access_removed', message: 'x', requestId: 'r' } }),
    )
    await sidebarEntry(wrapper).trigger('click')
    await save(wrapper, 'Mina')
    // The team's access-removed page replaces the app in place (MULTI_TEAM §2).
    await vi.waitFor(() => expect(wrapper.text()).toContain("You're no longer on this team"))
    expect(router.currentRoute.value.name).toBe('logger')
    expect(wrapper.text()).not.toContain("Couldn't save your name")
    expect(wrapper.text()).not.toContain('Name saved')
  })

  it('never writes a rename into a different viewer’s session', async () => {
    const { wrapper } = await mountShell(() =>
      json(200, { ...bootstrapFixture.viewer, membershipId: 'someone-else', displayName: 'Mina' }),
    )
    await sidebarEntry(wrapper).trigger('click')
    await save(wrapper, 'Mina')
    expect(useSession().bootstrap.value?.viewer.displayName).toBe('Sam')
  })

  it('drops "Name saved" when the player navigates', async () => {
    const { wrapper, router } = await mountShell(() => renamed('Mina'))
    await sidebarEntry(wrapper).trigger('click')
    await save(wrapper, 'Mina')
    expect(wrapper.find('main [aria-live] .name-saved').text()).toContain('Name saved')
    await router.push(teamRoute('/decks'))
    await flushPromises()
    expect(wrapper.text()).not.toContain('Name saved')
  })
})

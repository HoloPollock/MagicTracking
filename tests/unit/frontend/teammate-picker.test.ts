// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import TeammatePicker from '../../../src/components/logger/TeammatePicker.vue'
import { useTeammates } from '../../../src/composables/useTeam'
import { clearPrivateState, resetSessionForTests } from '../../../src/composables/useSession'
import './session-fixture' // team-scoped paths read the test team

const priya = { membershipId: 'p2', displayName: 'Priya Nair' }
const sam = { membershipId: 'p4', displayName: 'Sam Okafor' }
const jordan = { membershipId: 'p3', displayName: 'Jordan Lee' }

type Props = InstanceType<typeof TeammatePicker>['$props']
function picker(props: Partial<Props> = {}) {
  return mount(TeammatePicker, {
    props: {
      value: null,
      teammates: [priya, sam],
      status: 'ready',
      isFormer: (id: string) => id === jordan.membershipId,
      ...props,
    },
    attachTo: document.body,
  })
}
const options = () => [...document.querySelectorAll('[role="option"]')]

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
})

describe('teammate picker (#421)', () => {
  it('is one closed button by default that opens the “Teammates” list and asks for the roster', async () => {
    const w = picker()
    const add = w.get('button[aria-haspopup="dialog"]')
    expect(add.text()).toBe('Opponent was a teammate (optional)')
    expect(w.find('[role="group"]').exists()).toBe(false)
    expect(w.get('dialog').attributes('open')).toBeUndefined()

    await add.trigger('click')
    expect(w.emitted('open')).toHaveLength(1)
    expect(w.get('dialog').attributes('open')).toBeDefined()
    expect(w.get('#teammate-sheet-title').text()).toBe('Which teammate did you play?')
    expect(w.get('[role="listbox"]').attributes('aria-label')).toBe('Teammates')
    expect(options().map((o) => o.textContent?.trim())).toEqual(['Priya Nair', 'Sam Okafor'])
    expect(document.activeElement).toBe(options()[0])
  })

  it('chooses with Enter, closes the sheet, and emits the teammate', async () => {
    const w = picker()
    await w.get('button').trigger('click')
    await w.findAll('[role="option"]')[1]!.trigger('keydown', { key: 'Enter' })
    expect(w.emitted('select')).toEqual([[sam]])
    expect(w.get('dialog').attributes('open')).toBeUndefined()
  })

  it('shows the chip with a Clear button, Change, and the help line once chosen', async () => {
    // Like the page: the draft clears the value as soon as Clear is emitted.
    const w = picker({ value: sam, onClear: () => void w.setProps({ value: null }) })
    expect(w.get('#teammate-label').text()).toBe('Teammate opponent (optional)')
    expect(w.get('.mt-selection__text').text()).toBe('Sam Okafor')
    expect(w.text()).toContain('Change teammate')
    expect(w.text()).toContain('Your own results still count it.')
    await w.get('[aria-label="Clear teammate opponent"]').trigger('click')
    expect(w.emitted('clear')).toHaveLength(1)
    await w.vm.$nextTick()
    expect(document.activeElement?.textContent?.trim()).toBe('Opponent was a teammate (optional)')
  })

  it('marks the current choice selected when Change reopens the list', async () => {
    const w = picker({ value: sam })
    await w.get('.mt-unknown-link').trigger('click')
    const selected = document.querySelector('[aria-selected="true"]')!
    expect(selected.textContent?.trim()).toBe('Sam Okafor')
    expect(document.activeElement).toBe(selected)
  })

  it('keeps a stored former member, marked, as the current choice and lists no other', async () => {
    const w = picker({ value: jordan, stored: jordan })
    expect(w.get('.mt-selection__text').text()).toBe('Jordan Lee Former member')
    await w.get('.mt-unknown-link').trigger('click')
    expect(options().map((o) => o.textContent?.trim())).toEqual([
      'Jordan LeeFormer member · current choice',
      'Priya Nair',
      'Sam Okafor',
    ])
    expect(options()[0]!.getAttribute('aria-selected')).toBe('true')
  })

  it.each([
    ['ready', 'No teammates yet. They appear here once they join the team.'],
    ['loading', 'Loading teammates…'],
    ['failed', "Couldn't load your teammates. Close this and try again."],
  ] as const)('with no teammates (%s) says so', async (status, text) => {
    const w = picker({ teammates: [], status })
    await w.get('button').trigger('click')
    expect(w.find('[role="listbox"]').exists()).toBe(false)
    expect(w.get('.mt-listbox__empty').text()).toBe(text)
  })

  it('shows a field error on the chip, described from its Clear button', () => {
    const w = picker({ value: sam, error: "Sam Okafor isn't on the team any more." })
    expect(w.get('.mt-selection').classes()).toContain('mt-input--invalid')
    expect(w.get('[aria-label="Clear teammate opponent"]').attributes('aria-describedby')).toBe(
      'teammate-error',
    )
    expect(w.get('#teammate-error').text()).toContain("Sam Okafor isn't on the team any more.")
  })

  it('moves focus onto the first option once a roster still loading at first open arrives', async () => {
    const w = picker({ teammates: [], status: 'loading' })
    await w.get('button').trigger('click')
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Close')
    await w.setProps({ teammates: [priya, sam], status: 'ready' })
    expect(document.activeElement).toBe(options()[0])
  })

  it('closes on Esc and returns focus to the button that opened it', async () => {
    const w = picker({ value: sam })
    const change = w.get('.mt-unknown-link')
    await change.trigger('click')
    await w.get('dialog').trigger('cancel')
    expect(w.get('dialog').attributes('open')).toBeUndefined()
    expect(document.activeElement).toBe(change.element)
  })
})

describe('useTeammates (#421)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    resetSessionForTests()
  })
  const roster = (...names: string[]) =>
    Response.json({
      members: names.map((displayName, i) => ({
        membershipId: `m${i}`,
        displayName,
        role: 'member',
        status: 'active',
        removedAt: null,
        isSelf: false,
      })),
    })

  it('forgets the roster on private-state clear and refetches on the next load', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(roster('Priya Nair'))
      .mockResolvedValueOnce(roster('Sam Okafor'))
    vi.stubGlobal('fetch', fetch)
    const scope = effectScope()
    const r = scope.run(() => useTeammates())!
    await r.load()
    expect(r.teammates.value.map((m) => m.displayName)).toEqual(['Priya Nair'])
    clearPrivateState('unauthenticated')
    expect(r.status.value).toBe('loading')
    expect(r.teammates.value).toEqual([])
    await r.load()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(r.teammates.value.map((m) => m.displayName)).toEqual(['Sam Okafor'])
    scope.stop()
  })

  it('ignores a roster that arrives after private state was cleared', async () => {
    let answer!: (res: Response) => void
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))),
    )
    const scope = effectScope()
    const r = scope.run(() => useTeammates())!
    const loading = r.load()
    clearPrivateState('unauthenticated')
    answer(roster('Priya Nair'))
    await loading
    expect(r.status.value).toBe('loading')
    expect(r.teammates.value).toEqual([])
    scope.stop()
  })

  it('ignores a failure that arrives after private state was cleared', async () => {
    let answer!: (res: Response) => void
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))),
    )
    const scope = effectScope()
    const r = scope.run(() => useTeammates())!
    const loading = r.load()
    clearPrivateState('unauthenticated')
    answer(new Response(null, { status: 503 }))
    await loading
    expect(r.status.value).toBe('loading')
    scope.stop()
  })

  it('retries after a failed load, then lists active teammates A–Z and knows who has left', async () => {
    const member = (membershipId: string, displayName: string, over = {}) => ({
      membershipId,
      displayName,
      role: 'member',
      status: 'active',
      removedAt: null,
      isSelf: false,
      ...over,
    })
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(
        Response.json({
          members: [
            member('p4', 'Sam Okafor'),
            member('p1', 'Taylor', { isSelf: true }),
            member('p3', 'Jordan Lee', { status: 'removed', removedAt: '2026-12-01T00:00:00Z' }),
            member('p2', 'Priya Nair'),
          ],
        }),
      )
    vi.stubGlobal('fetch', fetch)
    const scope = effectScope()
    const roster = scope.run(() => useTeammates())!
    expect(roster.status.value).toBe('loading')
    await roster.load()
    expect(roster.status.value).toBe('failed')
    expect(roster.isFormer('p3')).toBe(false) // unknown until loaded: no badge
    await roster.load()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(roster.status.value).toBe('ready')
    expect(roster.teammates.value.map((m) => m.displayName)).toEqual(['Priya Nair', 'Sam Okafor'])
    expect(roster.isFormer('p3')).toBe(true)
    expect(roster.isFormer('p2')).toBe(false)
    await roster.load() // loaded once per page
    expect(fetch).toHaveBeenCalledTimes(2)
    scope.stop()
  })
})

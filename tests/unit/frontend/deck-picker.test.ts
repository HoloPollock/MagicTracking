// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { beforeAll, describe, expect, it } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { Deck } from '../../../shared/contracts/decks'
import DeckPicker from '../../../src/components/logger/DeckPicker.vue'
import { teamRoute, teamTestRoutes } from './session-fixture'

const deck = (id: string, format: Deck['format'] = 'pioneer'): Deck => ({
  id,
  name: `Deck ${id}`,
  format,
  archetype: { id: `a-${id}`, displayName: `Arch ${id}` },
  owner: { membershipId: 'm1', displayName: 'Sam' },
  archivedAt: null,
  hasMatches: false,
  version: 0,
})

beforeAll(() => {
  // happy-dom lacks the modal dialog methods; the browser provides them.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})

async function setup(props: Partial<InstanceType<typeof DeckPicker>['$props']> = {}) {
  const router = createRouter({ history: createMemoryHistory(), routes: teamTestRoutes() })
  await router.push(teamRoute())
  return mount(DeckPicker, {
    props: {
      decks: [deck('1'), deck('2', 'modern')],
      selected: deck('1'),
      unavailable: false,
      opponentChosen: false,
      ...props,
    },
    global: { plugins: [router] },
    attachTo: document.body,
  })
}

/** The name `aria-labelledby` gives: the text of each element it lists, without the hidden parts. */
const accessibleName = (el: Element) =>
  el
    .getAttribute('aria-labelledby')!
    .split(' ')
    .map((id) => document.getElementById(id)!.cloneNode(true) as Element)
    .map((part) => {
      part.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove())
      return part.textContent
    })
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()

/** The words on screen, as axe reads them: all the text but the screen-reader-only parts. */
const seenWords = (el: Element) => {
  const copy = el.cloneNode(true) as Element
  copy.querySelectorAll('.mt-sr-only').forEach((hidden) => hidden.remove())
  return copy.textContent.replace(/\s+/g, ' ').trim()
}

describe('deck picker', () => {
  // Voice control matches the words on the button, so all of them must be in its name (WCAG 2.5.3).
  it.each([
    [false, 'Your deck Choose a deck Choose'],
    [true, 'Your deck Choose a deck. Your last deck was archived. Choose'],
  ])('names the button with no deck chosen (last one archived: %s)', async (unavailable, name) => {
    const wrapper = await setup({ selected: null, unavailable })
    const trigger = wrapper.get('button.mt-deck-picker').element
    expect(accessibleName(trigger)).toBe(name)
    expect(seenWords(trigger)).toBe(name.replace('Your deck ', '').replace('.', ''))
    wrapper.unmount()
  })

  it('names the field with the chosen deck and opens a sheet of active decks', async () => {
    const wrapper = await setup()
    const trigger = wrapper.get('button.mt-deck-picker')
    expect(accessibleName(trigger.element)).toBe('Your deck Deck 1, Pioneer Arch 1 Change')
    expect(seenWords(trigger.element)).toBe('Deck 1 Pioneer Arch 1 Change')

    await trigger.trigger('click')
    expect(wrapper.get('dialog').attributes('open')).toBeDefined()
    const options = wrapper.findAll('[role="option"]')
    expect(options.map((o) => o.attributes('aria-selected'))).toEqual(['true', 'false'])
    wrapper.unmount()
  })

  it('emits the chosen deck, by click or keyboard, and closes', async () => {
    const wrapper = await setup()
    await wrapper.get('button.mt-deck-picker').trigger('click')
    await wrapper.findAll('[role="option"]')[1]!.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('select')![0]![0]).toMatchObject({ id: '2' })
    expect(wrapper.get('dialog').attributes('open')).toBeUndefined()
    wrapper.unmount()
  })

  it('gives no clearing warning while no opponent is chosen', async () => {
    const wrapper = await setup({ opponentChosen: false })
    const subs = wrapper.findAll('.mt-option__sub').map((s) => s.text())
    expect(subs).toEqual(['Arch 1', 'Arch 2'])
    wrapper.unmount()
  })

  it('warns that a deck in another format clears the chosen opponent', async () => {
    const wrapper = await setup({ opponentChosen: true })
    const subs = wrapper.findAll('.mt-option__sub').map((s) => s.text())
    expect(subs).toEqual(['Arch 1', 'Arch 2 · picking this clears the opponent'])
    wrapper.unmount()
  })

  it('asks for a deck when the remembered one is gone, never picking one', async () => {
    const wrapper = await setup({ selected: null, unavailable: true })
    expect(wrapper.get('#deck-value').text()).toBe('Choose a deck. Your last deck was archived.')
    expect(wrapper.get('button.mt-deck-picker').classes()).toContain('mt-deck-picker--empty')
    wrapper.unmount()
  })

  it('searches when there are more than 6 decks, and ArrowDown enters the list', async () => {
    const many = ['1', '2', '3', '4', '5', '6', '7'].map((id) => deck(id))
    const wrapper = await setup({ decks: many, selected: many[0]! })
    await wrapper.get('button.mt-deck-picker').trigger('click')
    const search = wrapper.get('input[type="search"]')
    await search.setValue('Deck 7')
    expect(wrapper.findAll('[role="option"]').map((o) => o.text())).toEqual([
      expect.stringContaining('Deck 7'),
    ])
    await search.trigger('keydown', { key: 'ArrowDown' })
    expect(document.activeElement).toBe(wrapper.get('[role="option"]').element)

    await search.setValue('nothing like it')
    expect(wrapper.get('[role="status"]').text()).toBe('No decks match “nothing like it”.')
    wrapper.unmount()
  })

  it('closes on Escape (cancel) and returns focus to the field', async () => {
    const wrapper = await setup()
    const trigger = wrapper.get('button.mt-deck-picker')
    await trigger.trigger('click')
    await wrapper.get('dialog').trigger('cancel')
    expect(wrapper.get('dialog').attributes('open')).toBeUndefined()
    expect(document.activeElement).toBe(trigger.element)
    wrapper.unmount()
  })

  it('shows a server deck error on the field', async () => {
    const wrapper = await setup({ error: 'That deck is no longer available. Choose a deck.' })
    const trigger = wrapper.get('button.mt-deck-picker')
    expect(trigger.attributes('aria-invalid')).toBeUndefined() // not valid on a button
    expect(wrapper.get(`#${trigger.attributes('aria-describedby')}`).text()).toContain('no longer')
    wrapper.unmount()
  })

  it('says how to start when you have no active decks', async () => {
    const wrapper = await setup({ decks: [], selected: null })
    await wrapper.get('button.mt-deck-picker').trigger('click')
    expect(wrapper.get('.mt-listbox__empty').text()).toBe(
      'You have no active decks. Add one to start logging.',
    )
    wrapper.unmount()
  })
})

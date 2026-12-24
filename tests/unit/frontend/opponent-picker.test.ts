// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { Archetype } from '../../../shared/contracts/archetypes'
import OpponentPicker from '../../../src/components/logger/OpponentPicker.vue'

const arch = (id: string, displayName: string, canonicalId = id): Archetype => ({
  id,
  format: 'pioneer',
  displayName,
  canonicalId,
})
const catalog = [
  arch('a1', 'Izzet Phoenix'),
  arch('a2', 'Boros Convoke'),
  arch('a3', 'Phoenix (old name)', 'a1'),
  arch('a4', 'Rakdos Midrange'),
]

function setup(value: InstanceType<typeof OpponentPicker>['$props']['value'] = null) {
  return mount(OpponentPicker, {
    props: { archetypes: catalog, listLoaded: true, formatLabel: 'Pioneer', value },
  })
}

describe('opponent picker', () => {
  it('lists every canonical archetype on focus, with no typing needed', async () => {
    const wrapper = setup()
    const input = wrapper.get('input[role="combobox"]')
    expect(input.attributes('placeholder')).toBe('Search Pioneer archetypes')
    await input.trigger('focus')

    expect(input.attributes('aria-expanded')).toBe('true')
    expect(wrapper.findAll('[role="option"]').map((o) => o.text())).toEqual([
      'Izzet Phoenix',
      'Boros Convoke',
      'Rakdos Midrange',
    ])
    expect(wrapper.get('[role="listbox"]').attributes('aria-label')).toBe('Pioneer archetypes')
  })

  it('filters as you type, highlights the match, and chooses with arrows and Enter', async () => {
    const wrapper = setup()
    const input = wrapper.get('input[role="combobox"]')
    await input.setValue('o')
    expect(wrapper.findAll('[role="option"]:not(.mt-option--create)')).toHaveLength(3)
    await input.setValue('ix')
    expect(wrapper.get('[role="option"] mark').text()).toBe('ix')

    await input.setValue('o')
    await input.trigger('keydown', { key: 'ArrowDown' })
    expect(input.attributes('aria-activedescendant')).toBe('opp-option-1')
    await input.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('select')![0]![0]).toEqual({
      kind: 'known',
      archetype: { id: 'a2', displayName: 'Boros Convoke' },
    })
  })

  it('never submits on Enter, even with no match or a closed list', async () => {
    const wrapper = setup()
    const input = wrapper.get('input')
    await input.setValue('Mono Green')
    const enter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true })
    input.element.dispatchEvent(enter)
    expect(enter.defaultPrevented).toBe(true)
    expect(wrapper.emitted('select')).toBeUndefined()

    await input.trigger('keydown', { key: 'Escape' })
    expect(input.attributes('aria-expanded')).toBe('false')
    await input.trigger('click')
    expect(input.attributes('aria-expanded')).toBe('true')
  })

  it('moves focus to Clear opponent once a choice replaces the input', async () => {
    const wrapper = mount(OpponentPicker, {
      props: { archetypes: catalog, listLoaded: true, formatLabel: 'Pioneer', value: null },
      attachTo: document.body,
    })
    await wrapper
      .findAll('button')
      .find((b) => b.text().startsWith("Don't know"))!
      .trigger('click')
    await wrapper.setProps({ value: { kind: 'unknown' } })
    await wrapper.vm.$nextTick()
    await wrapper.vm.$nextTick()
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Clear opponent')
    wrapper.unmount()
  })

  it('stays closed when the page moves focus here, and opens on a click', async () => {
    const wrapper = mount(OpponentPicker, {
      props: { archetypes: catalog, listLoaded: true, formatLabel: 'Pioneer', value: null },
      attachTo: document.body,
    })
    ;(wrapper.vm as unknown as { focus: () => void }).focus()
    const input = wrapper.get('input')
    expect(document.activeElement).toBe(input.element)
    expect(input.attributes('aria-expanded')).toBe('false')
    await input.trigger('click')
    expect(input.attributes('aria-expanded')).toBe('true')
    wrapper.unmount()
  })

  it('offers to create a name with no exact match, and chooses it from the keyboard', async () => {
    const wrapper = setup()
    const input = wrapper.get('input')
    await input.setValue('  izzet PHOENIX ')
    expect(wrapper.find('.mt-option--create').exists()).toBe(false) // exact name, any case

    await input.setValue('Mono Green')
    const create = wrapper.get('.mt-option--create')
    expect(create.text()).toContain('Create “Mono Green”')
    expect(create.text()).toContain('Adds it to Pioneer for the whole team')
    await input.trigger('keydown', { key: 'ArrowDown' })
    expect(input.attributes('aria-activedescendant')).toBe(create.attributes('id'))
    await input.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('create')).toEqual([['Mono Green']])
    expect((input.element as HTMLInputElement).value).toBe('Mono Green') // kept until it succeeds
  })

  it('sends Create only once while a create is in flight', async () => {
    const wrapper = mount(OpponentPicker, {
      props: {
        archetypes: catalog,
        listLoaded: true,
        formatLabel: 'Pioneer',
        value: null,
        creating: true,
      },
    })
    const input = wrapper.get('input')
    await input.setValue('Mono Green')
    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('create')).toBeUndefined()
    expect(input.attributes('aria-busy')).toBe('true')
  })

  it('says nothing matches only once the list has loaded, without another keystroke (#599)', async () => {
    const wrapper = setup()
    await wrapper.setProps({ archetypes: [], listLoaded: false })
    await wrapper.get('input').setValue('Mono Green')
    expect(wrapper.find('.mt-listbox__empty').exists()).toBe(false)
    expect(wrapper.get('.mt-option--create').text()).toContain('Create “Mono Green”')
    await wrapper.setProps({ listLoaded: true }) // loaded, and empty
    expect(wrapper.find('.mt-listbox__empty').exists()).toBe(true)
    expect(wrapper.get('.mt-option--create').text()).toContain('Create “Mono Green”')
  })

  it('says when nothing matches', async () => {
    const wrapper = setup()
    await wrapper.get('input').setValue('Mono Green')
    expect(wrapper.get('.mt-listbox__empty').text()).toBe(
      'No Pioneer archetype matches “Mono Green”.',
    )
    // With Create offered, the line isn't announced as a dead end.
    expect(wrapper.get('.mt-listbox__empty').attributes('role')).toBeUndefined()

    // Leaving the field closes the list but keeps the line, so nothing below it moves (#589).
    await wrapper.get('#opp-input').trigger('blur')
    expect(wrapper.get('#opp-input').attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('.mt-listbox__empty').exists()).toBe(true)
  })

  it('marks the opponent as Unknown', async () => {
    const wrapper = setup()
    await wrapper
      .findAll('button')
      .find((b) => b.text() === "Don't know? Mark as Unknown")!
      .trigger('click')
    expect(wrapper.emitted('select')![0]![0]).toEqual({ kind: 'unknown' })
  })

  it('shows the chosen opponent as a chip that can be cleared', async () => {
    const wrapper = setup({ kind: 'unknown' })
    expect(wrapper.get('.mt-selection').text()).toBe('Unknown archetype')
    expect(wrapper.get('.mt-selection').classes()).toContain('mt-selection--unknown')
    await wrapper.get('[aria-label="Clear opponent"]').trigger('click')
    expect(wrapper.emitted('clear')).toHaveLength(1)
  })

  it('shows a field error tied to the input', () => {
    const wrapper = mount(OpponentPicker, {
      props: {
        archetypes: catalog,
        listLoaded: true,
        formatLabel: 'Pioneer',
        value: null,
        error: "Choose the opponent's archetype, or mark it as Unknown.",
      },
    })
    const input = wrapper.get('input')
    expect(input.attributes('aria-invalid')).toBe('true')
    expect(wrapper.get(`#${input.attributes('aria-describedby')}`).text()).toContain('Unknown')
  })
})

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
  return mount(OpponentPicker, { props: { archetypes: catalog, formatLabel: 'Pioneer', value } })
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
    expect(wrapper.findAll('[role="option"]')).toHaveLength(3)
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

  it('says when nothing matches', async () => {
    const wrapper = setup()
    await wrapper.get('input').setValue('Mono Green')
    expect(wrapper.text()).toContain('No Pioneer archetype matches “Mono Green”.')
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

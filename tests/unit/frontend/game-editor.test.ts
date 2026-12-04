// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { describe, expect, it } from 'vitest'
import GameEditor from '../../../src/components/logger/GameEditor.vue'
import { useMatchDraft } from '../../../src/composables/useMatchDraft'

function setup(saveAttempted = false) {
  const draft = useMatchDraft()
  const wrapper = mount(GameEditor, { props: { draft, saveAttempted }, attachTo: document.body })
  const button = (name: string) => wrapper.findAll('button').find((b) => b.text() === name)!
  return { draft, wrapper, button }
}

describe('game editor', () => {
  it('appends games, shows the score, and announces each game', async () => {
    const { wrapper, button } = setup()
    expect(wrapper.text()).toContain("Tap game 1's result")

    await button('Win').trigger('click')
    await button('Loss').trigger('click')
    await flushPromises()
    expect(wrapper.get('.mt-score').text()).toContain('1–1 tied')
    expect(wrapper.get('[aria-live]').text()).toBe('Game 2: Loss. Score 1–1, tied.')
    expect(wrapper.findAll('.mt-sequence .mt-sr-only').map((s) => s.text())).toEqual([
      'Game 1: Win',
      'Game 2: Loss',
    ])
    expect(wrapper.get('.mt-results').attributes('aria-label')).toBe('Add game 3 result')
  })

  it('stops at two wins with disabled buttons and help, and Undo removes the last game', async () => {
    const { wrapper, button, draft } = setup()
    await button('Win').trigger('click')
    await button('Win').trigger('click')

    expect(
      wrapper.findAll('.mt-results button').every((b) => b.attributes('disabled') !== undefined),
    ).toBe(true)
    expect(wrapper.text()).toContain('Match over: a side has 2 game wins. Undo to change a game.')
    expect(wrapper.get('[aria-live]').text()).toBe('Game 2: Win. Match over: Win 2–0.')
    // The result buttons are disabled now, so focus moved to Undo instead of being lost.
    expect(document.activeElement).toBe(button('Undo game 2').element)

    await button('Undo game 2').trigger('click')
    await flushPromises()
    expect(draft.games.value).toEqual(['W'])
    expect(wrapper.get('[aria-live]').text()).toBe('Game 2 removed. Score 1–0.')
    expect(wrapper.text()).toContain('1–0 can be saved as a win')

    await button('Undo game 1').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(button('Win').element) // Undo is gone
    wrapper.unmount()
  })

  it('announces a repeated message again after an undo', async () => {
    const { wrapper, button } = setup()
    await button('Win').trigger('click')
    await flushPromises()
    await button('Undo game 1').trigger('click')
    await flushPromises()
    await button('Win').trigger('click')
    await flushPromises()
    expect(wrapper.get('[aria-live]').text()).toBe('Game 1: Win. Score 1–0.')
    wrapper.unmount()
  })

  it('asks to confirm a draw after a drawn game leaves wins tied, and the checkbox sets it', async () => {
    const { wrapper, button, draft } = setup()
    await button('Win').trigger('click')
    await button('Loss').trigger('click')
    expect(wrapper.find('.mt-alert--warning').exists()).toBe(false) // a plain 1–1 stays quiet

    await button('Draw').trigger('click')
    expect(wrapper.get('.mt-alert--warning').text()).toContain('Game wins are tied 1–1')
    await wrapper.get('input[type="checkbox"]').setValue(true)
    expect(draft.drawConfirmed.value).toBe(true)
    expect(wrapper.get('.mt-score').text()).toContain('1–1 Draw')
    await wrapper.get('input[type="checkbox"]').setValue(false)
    expect(draft.drawConfirmed.value).toBe(false)
  })

  it('shows the tie prompt with its error after a refused save', async () => {
    const { wrapper, draft } = setup(true)
    draft.addGame('W')
    draft.addGame('L')
    await draft.save()
    await wrapper.vm.$nextTick()
    const box = wrapper.get('input[type="checkbox"]')
    expect(box.attributes('aria-invalid')).toBe('true')
    expect(wrapper.get(`#${box.attributes('aria-describedby')}`).text()).toContain('Confirm')
  })

  it('switches to match only with arrow keys and records the outcome as a radio', async () => {
    const { wrapper, button, draft } = setup()
    await wrapper.get('[role="radiogroup"]').trigger('keydown', { key: 'ArrowRight' })
    expect(draft.mode.value).toBe('match_only')
    expect(wrapper.text()).toContain('Record just the match result.')

    const group = wrapper.get('[aria-label="Match result"]')
    expect(group.findAll('[tabindex="0"]').map((b) => b.text())).toEqual(['Win'])
    await button('Loss').trigger('click')
    expect(draft.outcome.value).toBe('L')
    await group.trigger('keydown', { key: 'ArrowRight' })
    expect(draft.outcome.value).toBe('D')
    expect(group.get('[aria-checked="true"]').text()).toBe('Draw')
    expect(group.findAll('[tabindex="0"]').map((b) => b.text())).toEqual(['Draw'])
    wrapper.unmount()
  })

  it.each([
    ['ArrowUp', 'D'],
    ['ArrowLeft', 'D'],
    ['ArrowDown', 'W'],
  ])('with no outcome yet, %s picks %s', async (key, expected) => {
    const { wrapper, draft } = setup()
    draft.setMode('match_only')
    await flushPromises()
    await wrapper.get('[aria-label="Match result"]').trigger('keydown', { key })
    expect(draft.outcome.value).toBe(expected)
    wrapper.unmount()
  })

  it('empties the live region before each message, so a repeat is announced again', async () => {
    const { wrapper, button } = setup()
    await button('Win').trigger('click')
    await flushPromises()
    const region = wrapper.get('[aria-live]').element
    ;(button('Loss').element as HTMLButtonElement).click()
    // announce() clears, awaits one tick (Vue renders ''), then sets the text; this tick runs
    // after that render and before the next one, so it sees the cleared region.
    await nextTick()
    expect(region.textContent).toBe('') // rendered empty first…
    await flushPromises()
    expect(region.textContent).toBe('Game 2: Loss. Score 1–1, tied.') // …then the message
    wrapper.unmount()
  })
})

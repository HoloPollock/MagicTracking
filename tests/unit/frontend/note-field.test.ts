// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import NoteField from '../../../src/components/logger/NoteField.vue'
import { useMatchDraft } from '../../../src/composables/useMatchDraft'

// One component serves the logger and match edit (mockups 31 and 71).
const mountNote = (open: boolean, error?: string) =>
  mount(NoteField, { props: { draft: useMatchDraft(), open, error } })

describe('NoteField privacy hint (#269)', () => {
  it('stays collapsed by default, with the hint inside the hidden panel', () => {
    const w = mountNote(false)
    expect(w.get('[aria-controls="note-panel"]').attributes('aria-expanded')).toBe('false')
    expect(w.get('#note-panel').attributes('hidden')).toBeDefined()
  })

  it('shows the hint once expanded, linked to the note', () => {
    const w = mountNote(true)
    expect(w.get('#note-panel').attributes('hidden')).toBeUndefined()
    expect(w.get('#note-help').text()).toBe(
      "Teammates can read notes. Only you can edit them. Don't include opponents' names or personal details.",
    )
    const note = w.get('textarea')
    expect(note.attributes('aria-describedby')).toBe('note-help')
    expect(note.attributes('required')).toBeUndefined()
  })

  it('keeps the hint described alongside an error', () => {
    expect(mountNote(true, 'Too long.').get('textarea').attributes('aria-describedby')).toBe(
      'note-error note-help',
    )
  })
})

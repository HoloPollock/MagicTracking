import { describe, expect, it } from 'vitest'
import type { Deck } from '../../../shared/contracts/decks'
import { useDeckForm } from '../../../src/composables/useDeckForm'

const deck = (over: Partial<Deck> = {}): Deck => ({
  id: 'd1',
  name: 'Rakdos Midrange',
  format: 'pioneer',
  archetype: { id: 'a1', displayName: 'Rakdos Midrange' },
  owner: { membershipId: 'm1', displayName: 'Sam' },
  archivedAt: null,
  hasMatches: true,
  version: 3,
  ...over,
})

describe('deck form', () => {
  it('starts a new deck with no format and asks for every field', () => {
    const form = useDeckForm({ ownDecks: () => [] })
    expect(form.draft.format).toBeNull()

    expect(form.validate()).toBe(false)
    expect(form.errors.value).toEqual({
      name: 'Give the deck a name.',
      format: 'Choose a format.',
      archetype: 'Choose an archetype, or create one.',
    })
  })

  it('rejects a name you already use, ignoring case and spacing, including archived decks', () => {
    const own = [deck({ archivedAt: '2026-11-01T00:00:00Z' })]
    const form = useDeckForm({ ownDecks: () => own })
    Object.assign(form.draft, {
      name: '  rakdos   MIDRANGE ',
      format: 'pioneer',
      archetype: { id: 'a1', displayName: 'x' },
    })

    expect(form.validate()).toBe(false)
    expect(form.errors.value.name).toBe(
      'You already have a deck called “rakdos   MIDRANGE”. Choose another name.',
    )
  })

  it('lets a deck keep its own name when edited', () => {
    const d = deck()
    const form = useDeckForm({ deck: d, ownDecks: () => [d] })
    expect(form.validate()).toBe(true)
    expect(form.toEditRequest()).toEqual({ name: 'Rakdos Midrange', archetypeId: 'a1', version: 3 })
  })

  it('clears the archetype when the format changes', () => {
    const form = useDeckForm({ ownDecks: () => [] })
    form.setFormat('pioneer')
    form.draft.archetype = { id: 'a1', displayName: 'Rakdos Midrange' }
    form.setFormat('modern')
    expect(form.draft).toMatchObject({ format: 'modern', archetype: null })
    expect(form.dirty.value).toBe(true)
  })

  it('locks the format once the deck has a match, and sends no format', () => {
    const form = useDeckForm({ deck: deck({ hasMatches: true }), ownDecks: () => [] })
    expect(form.formatLocked).toBe(true)
    form.setFormat('modern')
    expect(form.draft.format).toBe('pioneer')
    expect(form.dirty.value).toBe(false)
    expect(form.toEditRequest()).not.toHaveProperty('format')
  })

  it('lets a deck with no matches change format, clearing the archetype, and sends it', () => {
    const form = useDeckForm({ deck: deck({ hasMatches: false }), ownDecks: () => [] })
    expect(form.formatLocked).toBe(false)
    form.setFormat('modern')
    expect(form.draft).toMatchObject({ format: 'modern', archetype: null })
    expect(form.dirty.value).toBe(true)
    form.draft.archetype = { id: 'a2', displayName: 'Boros Energy' }
    expect(form.toEditRequest()).toEqual({
      name: 'Rakdos Midrange',
      format: 'modern',
      archetypeId: 'a2',
      version: 3,
    })
  })

  it('shows API field errors next to their fields', () => {
    const form = useDeckForm({ ownDecks: () => [] })
    form.applyServerErrors({
      name: [{ code: 'duplicate', message: 'Taken.' }],
      archetypeId: [{ code: 'wrong_format', message: 'Pick a Modern archetype.' }],
    })
    expect(form.errors.value).toEqual({ name: 'Taken.', archetype: 'Pick a Modern archetype.' })
  })

  it('shows fixed text instead of raw validator text from the server', () => {
    const form = useDeckForm({ ownDecks: () => [] })
    form.applyServerErrors({ name: [{ code: 'too_small', message: 'Too small: expected string' }] })
    expect(form.errors.value).toEqual({ name: 'Check this field and try again.' })
  })

  it('builds a trimmed create request', () => {
    const form = useDeckForm({ ownDecks: () => [] })
    Object.assign(form.draft, {
      name: ' Boros Convoke ',
      format: 'pioneer',
      archetype: { id: 'a9', displayName: 'Boros Convoke' },
    })
    expect(form.validate()).toBe(true)
    expect(form.toCreateRequest()).toEqual({
      name: 'Boros Convoke',
      format: 'pioneer',
      archetypeId: 'a9',
    })
  })
})

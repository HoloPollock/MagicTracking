import { computed, reactive, ref } from 'vue'
import type { Format } from '../../shared/contracts/common'
import {
  DECK_NAME_MAX,
  type CreateDeckRequest,
  type Deck,
  type EditDeckRequest,
} from '../../shared/contracts/decks'
import type { FieldErrors } from '../../shared/contracts/errors'
import { fieldErrorText } from '../lib/errorText'

type ArchetypeRef = Deck['archetype']

export type DeckField = 'name' | 'format' | 'archetype'

/** Matches duplicate names the way the mockup describes: ignoring case and spacing. */
const normalize = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase()

/**
 * Draft state and client-side checks for the create/edit deck sheet (mockup 30). The server
 * re-validates everything; these checks only give faster feedback.
 */
export function useDeckForm(options: { deck?: Deck | undefined; ownDecks: () => readonly Deck[] }) {
  const { deck } = options
  const draft = reactive({
    name: deck?.name ?? '',
    format: (deck?.format ?? null) as Format | null, // no default on create (mockup notes)
    archetype: (deck?.archetype ?? null) as ArchetypeRef | null,
  })
  const errors = ref<Partial<Record<DeckField, string>>>({})
  /** A deck's format can't change after its first match (PRODUCT_DESIGN §5). */
  const formatLocked = deck?.hasMatches ?? false

  const dirty = computed(
    () =>
      draft.name !== (deck?.name ?? '') ||
      draft.format !== (deck?.format ?? null) ||
      draft.archetype?.id !== deck?.archetype.id,
  )

  /** Archetypes belong to one format, so a new format clears the archetype. */
  function setFormat(format: Format) {
    if (formatLocked || format === draft.format) return
    draft.format = format
    draft.archetype = null
  }

  function validate(): boolean {
    const next: Partial<Record<DeckField, string>> = {}
    const name = draft.name.trim()
    if (!name) next.name = 'Give the deck a name.'
    else if (name.length > DECK_NAME_MAX)
      next.name = `Keep the name to ${DECK_NAME_MAX} characters or fewer.`
    else if (
      options.ownDecks().some((d) => d.id !== deck?.id && normalize(d.name) === normalize(name))
    ) {
      next.name = `You already have a deck called “${name}”. Choose another name.`
    }
    if (!draft.format) next.format = 'Choose a format.'
    if (!draft.archetype) next.archetype = 'Choose an archetype, or create one.'
    errors.value = next
    return Object.keys(next).length === 0
  }

  /** Puts the API's field errors next to their fields (`archetypeId` belongs to Archetype). */
  function applyServerErrors(fieldErrors: FieldErrors) {
    const next: Partial<Record<DeckField, string>> = {}
    for (const [path, problems] of Object.entries(fieldErrors)) {
      const field = path === 'archetypeId' ? 'archetype' : path
      if (field === 'name' || field === 'format' || field === 'archetype') {
        next[field] = fieldErrorText(problems[0]!)
      }
    }
    errors.value = next
  }

  function toCreateRequest(): Omit<CreateDeckRequest, 'idempotencyKey'> {
    return { name: draft.name.trim(), format: draft.format!, archetypeId: draft.archetype!.id }
  }

  function toEditRequest(): EditDeckRequest {
    const request: EditDeckRequest = {
      name: draft.name.trim(),
      archetypeId: draft.archetype!.id,
      version: deck!.version,
    }
    // Only an unlocked deck sends `format`; the server checks the archetype against it.
    if (!formatLocked) request.format = draft.format!
    return request
  }

  return {
    draft,
    errors,
    formatLocked,
    dirty,
    setFormat,
    validate,
    applyServerErrors,
    toCreateRequest,
    toEditRequest,
  }
}

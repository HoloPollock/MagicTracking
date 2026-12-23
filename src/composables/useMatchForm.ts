import { computed, ref, watch } from 'vue'
import type { Archetype } from '../../shared/contracts/archetypes'
import type { Format } from '../../shared/contracts/common'
import { MATCH_FIELD_CODES as C } from '../../shared/domain/match-result'
import { OPPONENT_MEMBER_INVALID } from '../../shared/domain/teammate-opponent'
import { fieldErrorText } from '../lib/errorText'
import { createArchetype, loadCatalog } from './useArchetypes'
import type { DraftOpponent, useMatchDraft } from './useMatchDraft'

type Draft = ReturnType<typeof useMatchDraft>

// Field copy from mockup 31; the server repeats the same codes, so both map here.
const COPY: Record<string, string> = {
  required_deckId: 'Choose a deck.',
  required_opponent: "Choose the opponent's archetype, or mark it as Unknown.",
  [C.gamesRequired]: 'Enter at least one game result, or switch to Match only.',
  [C.outcomeRequired]: 'Choose Win, Loss or Draw.',
  [C.drawConfirmationRequired]: 'Confirm the draw, or add the missing game.',
  [C.gamesAfterMatchDecided]:
    'This match was already decided after an earlier game. Undo the extra games.',
}

/**
 * The draft's field errors as the logger and match edit show them (mockups 31 and 71): one
 * message per control and a summary naming what failed. Client and server errors map the same.
 */
export function useDraftErrors(draft: Draft) {
  function errorFor(...paths: string[]) {
    for (const [path, problems] of Object.entries(draft.fieldErrors.value)) {
      if (paths.some((p) => path === p || path.startsWith(`${p}.`))) {
        const problem = problems[0]!
        const { code } = problem
        if (path === 'deckId' && code !== 'required') {
          return 'That deck is no longer available. Choose a deck.'
        }
        return COPY[`${code}_${path}`] ?? COPY[code] ?? fieldErrorText(problem)
      }
    }
    return undefined
  }
  const deckError = computed(() => errorFor('deckId'))
  const opponentError = computed(() => errorFor('opponent'))
  const resultError = computed(() => errorFor('games', 'outcome'))
  const drawError = computed(() => errorFor('drawConfirmed'))
  const noteError = computed(() => errorFor('note'))
  /**
   * Mockup #417: shown on the chip, and the save alert points to it rather than the summary, since
   * the usual cause (the teammate left before saving) only the server can find.
   */
  const teammateError = computed(() => {
    const problem = draft.fieldErrors.value.opponentMember?.[0]
    if (!problem) return undefined
    const name = draft.teammate.value?.displayName
    return problem.code === OPPONENT_MEMBER_INVALID && name
      ? `${name} isn't on the team any more. Clear this, or choose another teammate.`
      : fieldErrorText(problem)
  })

  /** The summary names what actually failed (mockup copy for the usual opponent + result case). */
  const summary = computed(() => {
    const failed = [deckError, opponentError, resultError, drawError, noteError]
      .map((e) => e.value)
      .filter(Boolean)
    if (failed.length === 0) return null
    if (drawError.value && failed.length === 1) return drawError.value
    if (!deckError.value && !noteError.value && opponentError.value && resultError.value) {
      return "Choose the opponent's archetype and enter a result."
    }
    return failed.join(' ')
  })

  /** First invalid field, in form order (mockup 31: focus goes to the first invalid field). */
  function focusFirstInvalid(root: HTMLElement | null, focusOpponent: () => void) {
    const focus = (selector: string) => root?.querySelector<HTMLElement>(selector)?.focus()
    if (deckError.value) return focus('.mt-deck-picker')
    if (opponentError.value) return focusOpponent()
    if (resultError.value) return focus('.mt-results button:not([disabled])')
    if (drawError.value) return focus('.mt-check input')
    if (teammateError.value) return focus('[aria-label="Clear teammate opponent"]')
    if (noteError.value) return focus('textarea')
  }

  return {
    deckError,
    opponentError,
    resultError,
    drawError,
    noteError,
    teammateError,
    summary,
    focusFirstInvalid,
  }
}

/**
 * The opponent picker's catalog for the draft's format, loaded once per visit, plus inline
 * create (mockup 31): the server returns the existing archetype for a known name.
 */
export function useOpponentCatalog(format: () => Format | undefined, draft: Draft) {
  const catalog = ref<readonly Archetype[]>([])
  const problem = ref<string | null>(null)
  watch(
    format,
    async (f) => {
      catalog.value = []
      problem.value = null
      if (!f) return
      try {
        const list = await loadCatalog(f)
        if (format() === f) catalog.value = list // ignore a superseded load
      } catch {
        if (format() !== f) return // a superseded load's failure is moot
        problem.value =
          "Couldn't load the archetypes. Mark the opponent as Unknown archetype, or reload the page to try again."
      }
    },
    { immediate: true },
  )

  const creating = ref(false)
  async function create(displayName: string) {
    const f = format()
    if (!f || draft.pending.value || creating.value) return
    problem.value = null
    creating.value = true
    // The picker and Save stay usable while this waits. Any change of opponent since, including the
    // one a save makes by starting the next match, wins over this create.
    let superseded = false
    const stop = watch(draft.opponent, () => (superseded = true))
    try {
      const { archetype } = await createArchetype(f, displayName)
      // The deck may have changed format meanwhile; never select another format's archetype.
      if (format() !== f) return
      if (!superseded) {
        draft.selectOpponent({
          kind: 'known',
          archetype: { id: archetype.id, displayName: archetype.displayName },
        })
      }
      // Only suggestions: selecting never waits for the list, and its failure isn't the create's.
      void loadCatalog(f).then(
        (list) => {
          if (format() === f) catalog.value = list
        },
        () => undefined,
      )
    } catch {
      if (format() === f && !superseded) {
        problem.value = "Couldn't create the archetype. Check your connection and try again."
      }
    } finally {
      stop()
      creating.value = false
    }
  }
  function select(opponent: DraftOpponent) {
    problem.value = null
    draft.selectOpponent(opponent)
  }

  return { catalog, problem, creating, create, select }
}

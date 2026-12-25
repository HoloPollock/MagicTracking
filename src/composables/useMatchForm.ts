import { computed } from 'vue'
import type { Format } from '../../shared/contracts/common'
import { MATCH_FIELD_CODES as C } from '../../shared/domain/match-result'
import { OPPONENT_MEMBER_INVALID } from '../../shared/domain/teammate-opponent'
import { fieldErrorText, retryText } from '../lib/errorText'
import { useArchetypePicker } from './useArchetypePicker'
import type { useMatchDraft } from './useMatchDraft'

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

  const detailErrors = computed(() => ({
    platform: errorFor('platform'),
    playContext: errorFor('playContext'),
    playDraw: errorFor('playDraw'),
  }))
  const detailsRefused = computed(() => Object.values(detailErrors.value).some(Boolean))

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

  const failedText = (kept: 'Your entry is' | 'Your changes are') => {
    if (draft.detailsDropped.value) {
      if (!draft.isDirty.value) {
        return "Details can't be saved right now, and you didn't change anything else. Cancel to go back to the match."
      }
      return `${kept} still here, except the details, which can't be saved right now. Try again to save the rest.`
    }
    const next = teammateError.value
      ? 'Check the teammate opponent, then save again.'
      : detailsRefused.value
        ? 'Check the details, then save again.'
        : draft.failed.value && retryText(draft.failed.value)
    return `${kept} still here. ${next}`
  }

  /** First invalid field, in form order (mockup 31: focus goes to the first invalid field). */
  function focusFirstInvalid(root: HTMLElement | null, focusOpponent: () => void) {
    const focus = (selector: string) => root?.querySelector<HTMLElement>(selector)?.focus()
    if (deckError.value) return focus('.mt-deck-picker')
    if (opponentError.value) return focusOpponent()
    if (resultError.value) return focus('.mt-results button:not([disabled])')
    if (drawError.value) return focus('.mt-check input')
    if (teammateError.value) return focus('[aria-label="Clear teammate opponent"]')
    if (detailsRefused.value)
      return focus('#details-panel [aria-invalid="true"] [aria-checked="true"]')
    if (noteError.value) return focus('textarea')
  }

  return {
    deckError,
    opponentError,
    resultError,
    drawError,
    noteError,
    teammateError,
    detailErrors,
    detailsRefused,
    summary,
    failedText,
    focusFirstInvalid,
  }
}

/** The opponent picker for the draft's format (mockup 31). */
export function useOpponentCatalog(format: () => Format | undefined, draft: Draft) {
  const picker = useArchetypePicker({
    format,
    chosen: () => draft.opponent.value,
    onCreated: ({ id, displayName }) =>
      draft.selectOpponent({ kind: 'known', archetype: { id, displayName } }),
    loadFailedText:
      "Couldn't load the archetypes. Mark the opponent as Unknown archetype, or reload the page to try again.",
  })
  const create = (displayName: string) =>
    draft.pending.value ? undefined : picker.create(displayName)
  return { ...picker, create }
}

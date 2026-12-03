import { computed, readonly, ref } from 'vue'
import type { Format } from '../../shared/contracts/common'
import type { FieldErrors } from '../../shared/contracts/errors'
import { matchSchema, type CreateMatchRequest, type Match } from '../../shared/contracts/matches'
import {
  canAddGame,
  validateMatchResult,
  type GameResult,
  type MatchOutcome,
} from '../../shared/domain/match-result'
import { ApiError, apiRequest } from '../lib/api'

export interface DraftDeck {
  id: string
  format: Format
}
export type DraftOpponent =
  { kind: 'known'; archetype: { id: string; displayName: string } } | { kind: 'unknown' }

/**
 * The logger's draft and save flow (FRONTEND_ARCHITECTURE §5). Page-scoped: each logger page
 * creates its own. The result rules come from shared/domain; the server re-checks everything.
 */
export function useMatchDraft() {
  const deck = ref<DraftDeck | null>(null)
  const opponent = ref<DraftOpponent | null>(null)
  const mode = ref<'games' | 'match_only'>('games')
  const games = ref<GameResult[]>([])
  const outcome = ref<MatchOutcome | null>(null)
  const drawConfirmed = ref(false)
  const note = ref('')

  const pending = ref(false)
  const failed = ref<ApiError | null>(null)
  const fieldErrors = ref<FieldErrors>({})
  // The submission id stays the same while the payload does, so a retry can't double-log.
  let submission: { payload: string; id: string } | null = null

  const resultInput = computed(() =>
    mode.value === 'games'
      ? { mode: 'games' as const, games: games.value, drawConfirmed: drawConfirmed.value }
      : { mode: 'match_only' as const, ...(outcome.value && { outcome: outcome.value }) },
  )
  const preview = computed(() => validateMatchResult(resultInput.value))
  const canAdd = computed(() => mode.value === 'games' && canAddGame(games.value))
  const needsDrawConfirmation = computed(
    () => !preview.value.ok && 'drawConfirmed' in preview.value.fieldErrors,
  )
  const isEmpty = computed(
    () => !opponent.value && games.value.length === 0 && !outcome.value && !note.value.trim(),
  )

  /** Every edit is ignored while a save is pending (the brief pending-state lock). */
  const edit = (change: () => void) => {
    if (pending.value) return
    change()
    failed.value = null
  }

  /** Opponent archetypes belong to one format, so a deck in another format clears it. */
  const selectDeck = (next: DraftDeck) =>
    edit(() => {
      if (deck.value && deck.value.format !== next.format) opponent.value = null
      deck.value = next
    })
  const selectOpponent = (next: DraftOpponent) => edit(() => (opponent.value = next))
  const setMode = (next: 'games' | 'match_only') => edit(() => (mode.value = next))
  const addGame = (result: GameResult) =>
    edit(() => {
      if (!canAddGame(games.value)) return
      games.value = [...games.value, result]
      drawConfirmed.value = false
    })
  const removeGame = (index: number) =>
    edit(() => {
      games.value = games.value.filter((_, i) => i !== index)
      drawConfirmed.value = false
    })
  const setOutcome = (next: MatchOutcome) => edit(() => (outcome.value = next))
  const confirmDraw = () => edit(() => (drawConfirmed.value = true))
  const setNote = (next: string) => edit(() => (note.value = next))

  function validate(): CreateMatchRequest | null {
    const errors: FieldErrors = {}
    if (!deck.value) errors.deckId = [{ code: 'required', message: 'Choose your deck.' }]
    if (!opponent.value) {
      errors.opponent = [{ code: 'required', message: 'Choose the opponent, or Unknown.' }]
    }
    if (!preview.value.ok) Object.assign(errors, preview.value.fieldErrors)
    fieldErrors.value = errors
    if (Object.keys(errors).length > 0) return null
    const op = opponent.value!
    return {
      deckId: deck.value!.id,
      opponent: op.kind === 'known' ? { kind: 'known', archetypeId: op.archetype.id } : op,
      result: resultInput.value as CreateMatchRequest['result'],
      ...(note.value.trim() && { note: note.value.trim() }),
      idempotencyKey: '', // set below
    }
  }

  /** Resolves with the saved match only after the server confirms it, otherwise with null. */
  async function save(): Promise<Match | null> {
    if (pending.value) return null
    const request = validate()
    if (!request) return null
    const payload = JSON.stringify({ ...request, idempotencyKey: undefined })
    if (submission?.payload !== payload) submission = { payload, id: crypto.randomUUID() }
    request.idempotencyKey = submission.id

    pending.value = true
    failed.value = null
    try {
      const match = await apiRequest('/matches', {
        method: 'POST',
        body: request,
        schema: matchSchema,
      })
      // Keep the deck (and mode); clear everything about this match.
      opponent.value = null
      games.value = []
      outcome.value = null
      drawConfirmed.value = false
      note.value = ''
      submission = null
      return match
    } catch (error) {
      if (error instanceof ApiError) {
        failed.value = error
        if (error.fieldErrors) fieldErrors.value = error.fieldErrors
        return null
      }
      throw error
    } finally {
      pending.value = false
    }
  }

  // Read-only outside: every change goes through an action, so the pending lock holds.
  return {
    deck: readonly(deck),
    opponent: readonly(opponent),
    mode: readonly(mode),
    games: readonly(games),
    outcome: readonly(outcome),
    drawConfirmed: readonly(drawConfirmed),
    note: readonly(note),
    pending: readonly(pending),
    failed: readonly(failed),
    fieldErrors: readonly(fieldErrors),
    preview,
    canAdd,
    needsDrawConfirmation,
    isEmpty,
    selectDeck,
    selectOpponent,
    setMode,
    addGame,
    removeGame,
    setOutcome,
    confirmDraw,
    setNote,
    save,
  }
}

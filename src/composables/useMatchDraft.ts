import { computed, readonly, ref } from 'vue'
import type { Format } from '../../shared/contracts/common'
import type { FieldErrors } from '../../shared/contracts/errors'
import {
  matchResponseSchema,
  matchSchema,
  type CreateMatchRequest,
  type ListedMatch,
  type Match,
} from '../../shared/contracts/matches'
import {
  canAddGame,
  validateMatchResult,
  type GameResult,
  type MatchOutcome,
} from '../../shared/domain/match-result'
import { ApiError, apiRequest, LOAD_TIMEOUT_MS, teamPath } from '../lib/api'
import { useFlag } from './useFlag'
import { isRecent, type LastDetails } from './useLastDetails'
import { refreshSession } from './useSession'

/** A stalled save must not hold the pending lock forever; a timeout ends as a retryable failure. */
export const SAVE_TIMEOUT_MS = 15_000

/** Optional details (mockup 545); null is "Not set". */
export type MatchDetails = Pick<Match, 'platform' | 'playContext' | 'playDraw'>
const NO_DETAILS: MatchDetails = { platform: null, playContext: null, playDraw: null }

const isNotFound = (error: unknown) => error instanceof ApiError && error.status === 404

export type MemberRef = Match['reporter']

export interface DraftDeck {
  id: string
  format: Format
}
export type DraftOpponent =
  { kind: 'known'; archetype: { id: string; displayName: string } } | { kind: 'unknown' }

/**
 * The logger's draft and save flow (FRONTEND_ARCHITECTURE §5). Page-scoped: each logger page
 * creates its own. The result rules come from shared/domain; the server re-checks everything.
 * Given a saved match, the draft starts from it for edit mode (FRONTEND_ARCHITECTURE §6), and
 * `saveEdit` sends it with the version it was loaded at.
 */
export function useMatchDraft(editing?: ListedMatch) {
  const deck = ref<DraftDeck | null>(
    editing ? { id: editing.deck.id, format: editing.format } : null,
  )
  const opponent = ref<DraftOpponent | null>(
    editing?.opponent.kind === 'known'
      ? {
          kind: 'known',
          archetype: {
            id: editing.opponent.archetype.id,
            displayName: editing.opponent.archetype.displayName,
          },
        }
      : editing
        ? { kind: 'unknown' }
        : null,
  )
  const mode = ref<'games' | 'match_only'>(editing?.mode ?? 'games')
  const games = ref<GameResult[]>(editing?.mode === 'games' ? [...editing.games] : [])
  const outcome = ref<MatchOutcome | null>(editing?.mode === 'match_only' ? editing.outcome : null)
  // A saved tie was confirmed as a draw when it was logged.
  const drawConfirmed = ref(editing?.mode === 'games' && editing.outcome === 'D')
  const note = ref(editing?.note ?? '')
  /** The teammate this match was against, if any (#421); independent of deck and opponent. */
  const teammate = ref<MemberRef | null>(editing?.opponentMember ?? null)
  const startDetails: MatchDetails = {
    platform: editing?.platform ?? null,
    playContext: editing?.playContext ?? null,
    playDraw: editing?.playDraw ?? null,
  }
  const details = ref<MatchDetails>(startDetails)
  const detailsOn = useFlag('matchDetails')
  const usedDetails = computed(() => (detailsOn.value ? details.value : startDetails))
  const carriedFrom = ref<LastDetails | null>(null)
  const carried = computed(() => carriedFrom.value !== null)

  const pending = ref(false)
  const failed = ref<ApiError | null>(null)
  const fieldErrors = ref<FieldErrors>({})
  const detailsDropped = ref(false)
  const matchGone = ref(false)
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
    () =>
      !opponent.value &&
      games.value.length === 0 &&
      !outcome.value &&
      !note.value.trim() &&
      !teammate.value &&
      (carried.value || Object.values(usedDetails.value).every((value) => value === null)),
  )
  /** Edit mode: whether anything differs from the saved match the draft started from. */
  const snapshot = () =>
    JSON.stringify([
      opponent.value,
      mode.value,
      games.value,
      outcome.value,
      drawConfirmed.value,
      note.value.trim(),
      teammate.value?.membershipId,
      usedDetails.value,
    ])
  const initial = snapshot()
  const isDirty = computed(() => snapshot() !== initial)

  /**
   * Every edit is ignored while a save is pending (the brief pending-state lock). An edit clears
   * the errors of the fields it touches, so stale messages aren't announced.
   */
  const edit = (fields: string[], change: () => void) => {
    if (pending.value) return
    if (isEmpty.value && carriedFrom.value && !isRecent(carriedFrom.value)) {
      details.value = NO_DETAILS
      carriedFrom.value = null
    }
    change()
    failed.value = null
    fieldErrors.value = Object.fromEntries(
      Object.entries(fieldErrors.value).filter(
        ([path]) => !fields.some((f) => path === f || path.startsWith(`${f}.`)),
      ),
    )
  }
  const RESULT_FIELDS = ['games', 'outcome', 'drawConfirmed']

  /** Opponent archetypes belong to one format, so a deck in another format clears it. */
  const selectDeck = (next: DraftDeck) =>
    edit(['deckId'], () => {
      if (deck.value && deck.value.format !== next.format) opponent.value = null
      deck.value = next
    })
  const selectOpponent = (next: DraftOpponent) => edit(['opponent'], () => (opponent.value = next))
  const clearOpponent = () => edit(['opponent'], () => (opponent.value = null))
  const setMode = (next: 'games' | 'match_only') => edit(RESULT_FIELDS, () => (mode.value = next))
  const addGame = (result: GameResult) =>
    edit(RESULT_FIELDS, () => {
      if (!canAddGame(games.value)) return
      games.value = [...games.value, result]
      drawConfirmed.value = false
    })
  const removeGame = (index: number) =>
    edit(RESULT_FIELDS, () => {
      games.value = games.value.filter((_, i) => i !== index)
      drawConfirmed.value = false
    })
  const setOutcome = (next: MatchOutcome) => edit(RESULT_FIELDS, () => (outcome.value = next))
  const confirmDraw = (confirmed = true) =>
    edit(RESULT_FIELDS, () => (drawConfirmed.value = confirmed))
  const setNote = (next: string) => edit(['note'], () => (note.value = next))
  const selectTeammate = (next: MemberRef) =>
    edit(['opponentMember'], () => (teammate.value = next))
  const clearTeammate = () => edit(['opponentMember'], () => (teammate.value = null))

  const setDetails = (change: Partial<MatchDetails>) =>
    edit(Object.keys(change), () => {
      const next = { ...details.value, ...change }
      if (JSON.stringify(next) !== JSON.stringify(details.value)) carriedFrom.value = null
      details.value = next
    })
  const clearDetails = () => setDetails(NO_DETAILS)
  const carryDetails = (last: LastDetails) => {
    const { platform, playContext } = last
    details.value = { ...NO_DETAILS, platform, playContext }
    carriedFrom.value = platform || playContext ? last : null
  }

  /** The request without its submission id, or null with field errors set. */
  function validate(): Omit<CreateMatchRequest, 'idempotencyKey'> | null {
    const errors: FieldErrors = {}
    if (!deck.value) errors.deckId = [{ code: 'required', message: 'Choose a deck.' }]
    if (!opponent.value) {
      errors.opponent = [
        { code: 'required', message: "Choose the opponent's archetype, or mark it as Unknown." },
      ]
    }
    if (!preview.value.ok) Object.assign(errors, preview.value.fieldErrors)
    fieldErrors.value = errors
    if (!deck.value || !opponent.value || !preview.value.ok) return null
    const op = opponent.value
    const trimmedNote = note.value.trim()
    const { platform, playContext, playDraw } = usedDetails.value
    return {
      deckId: deck.value.id,
      opponent: op.kind === 'known' ? { kind: 'known', archetypeId: op.archetype.id } : op,
      result:
        mode.value === 'games'
          ? { mode: 'games', games: [...games.value], drawConfirmed: drawConfirmed.value }
          : { mode: 'match_only', outcome: preview.value.outcome },
      ...(trimmedNote && { note: trimmedNote }),
      ...(teammate.value && { opponentMember: teammate.value.membershipId }),
      ...(platform && { platform }),
      ...(playContext && { playContext }),
      ...(playDraw && { playDraw }),
    }
  }

  /** Validates, holds the pending lock while `send` runs, and keeps the draft on failure. */
  async function submit<T>(
    send: (request: Omit<CreateMatchRequest, 'idempotencyKey'>) => Promise<T>,
  ): Promise<T | null> {
    if (pending.value) return null
    const request = validate()
    if (!request) return null
    pending.value = true
    failed.value = null
    detailsDropped.value = false
    const before = snapshot()
    try {
      return await send(request)
    } catch (error) {
      // Without a caller signal, apiRequest only throws ApiError; anything else is a bug.
      if (!(error instanceof ApiError)) throw error
      if (error.status === 404 && !matchGone.value) {
        await refreshSession() // a feature that is off answers 404 too
        detailsDropped.value = snapshot() !== before
      }
      failed.value = error
      if (error.fieldErrors) fieldErrors.value = error.fieldErrors
      return null
    } finally {
      pending.value = false
    }
  }

  /** Resolves with the saved match only after the server confirms it, otherwise with null. */
  const save = (): Promise<Match | null> =>
    submit(async (request) => {
      const payload = JSON.stringify(request)
      if (submission?.payload !== payload) submission = { payload, id: crypto.randomUUID() }
      const match = await apiRequest(teamPath('/matches'), {
        method: 'POST',
        body: { ...request, idempotencyKey: submission.id },
        schema: matchSchema,
        timeoutMs: SAVE_TIMEOUT_MS,
      })
      // Keep the deck; clear everything about this match (FRONTEND_ARCHITECTURE §5 step 5).
      opponent.value = null
      mode.value = 'games'
      games.value = []
      outcome.value = null
      drawConfirmed.value = false
      note.value = ''
      teammate.value = null
      details.value = NO_DETAILS
      submission = null
      return match
    })

  /**
   * Edit mode: replaces the saved match at the version it was loaded at. A newer version on the
   * server fails with `stale_edit` and nothing is overwritten. The draft is kept either way.
   */
  const saveEdit = (): Promise<ListedMatch | null> =>
    submit(({ opponent, result, note, opponentMember }) => {
      if (!editing) throw new Error('saveEdit needs a match to edit')
      const { platform, playContext, playDraw } = usedDetails.value
      const path = teamPath(`/matches/${encodeURIComponent(editing.id)}`)
      return apiRequest(path, {
        method: 'PATCH',
        // The deck can't change; a missing note or teammate clears it (editMatchRequestSchema).
        body: {
          opponent,
          result,
          note,
          opponentMember,
          ...(platform !== editing.platform && { platform }),
          ...(playContext !== editing.playContext && { playContext }),
          ...(playDraw !== editing.playDraw && { playDraw }),
          version: editing.version,
        },
        schema: matchResponseSchema,
        timeoutMs: SAVE_TIMEOUT_MS,
      }).catch(async (error: unknown) => {
        if (isNotFound(error)) {
          matchGone.value = await apiRequest(path, {
            schema: matchResponseSchema,
            timeoutMs: LOAD_TIMEOUT_MS,
          }).then(() => false, isNotFound)
        }
        throw error
      })
    })

  // Read-only outside: every change goes through an action, so the pending lock holds.
  return {
    deck: readonly(deck),
    opponent: readonly(opponent),
    mode: readonly(mode),
    games: readonly(games),
    outcome: readonly(outcome),
    drawConfirmed: readonly(drawConfirmed),
    note: readonly(note),
    teammate: readonly(teammate),
    details: readonly(details),
    carried,
    pending: readonly(pending),
    failed: readonly(failed),
    fieldErrors: readonly(fieldErrors),
    detailsDropped: readonly(detailsDropped),
    matchGone: readonly(matchGone),
    preview,
    canAdd,
    needsDrawConfirmation,
    isEmpty,
    isDirty,
    selectDeck,
    selectOpponent,
    clearOpponent,
    setMode,
    addGame,
    removeGame,
    setOutcome,
    confirmDraw,
    setNote,
    selectTeammate,
    clearTeammate,
    setDetails,
    clearDetails,
    carryDetails,
    save,
    saveEdit,
  }
}

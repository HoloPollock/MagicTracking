import type { FieldErrors } from '../contracts/errors'

/**
 * Completed-match result rules (PRODUCT_DESIGN §6, BACKEND_ARCHITECTURE §7).
 * Pure: the logger uses it for instant feedback and the server for the authoritative check.
 */

export type GameResult = 'W' | 'L' | 'D'
export type MatchOutcome = 'W' | 'L' | 'D'

export const MATCH_FIELD_CODES = {
  gamesRequired: 'games_required',
  invalidGameResult: 'invalid_game_result',
  gamesAfterMatchDecided: 'games_after_match_decided',
  drawConfirmationRequired: 'draw_confirmation_required',
  outcomeRequired: 'outcome_required',
  gamesNotAllowed: 'games_not_allowed',
} as const

/** Input values are plain strings: they may come straight from an untrusted request. */
export type MatchResultInput =
  | { mode: 'games'; games: readonly string[]; drawConfirmed?: boolean }
  | { mode: 'match_only'; outcome?: string; games?: readonly unknown[] }

export type MatchResultValidation =
  | { ok: true; outcome: MatchOutcome; gameWins: number; gameLosses: number }
  | { ok: false; fieldErrors: FieldErrors }

const isResult = (value: unknown): value is GameResult =>
  value === 'W' || value === 'L' || value === 'D'

/** The logger's two-win stop: no more games once either side has two wins. */
export function canAddGame(games: readonly string[]): boolean {
  return games.filter((g) => g === 'W').length < 2 && games.filter((g) => g === 'L').length < 2
}

export function validateMatchResult(input: MatchResultInput): MatchResultValidation {
  const C = MATCH_FIELD_CODES
  const fail = (path: string, code: string, message: string): MatchResultValidation => ({
    ok: false,
    fieldErrors: { [path]: [{ code, message }] },
  })

  if (input.mode === 'match_only') {
    if (input.games !== undefined && input.games.length > 0) {
      return fail('games', C.gamesNotAllowed, 'A match-only result has no game results.')
    }
    if (!isResult(input.outcome)) {
      return fail('outcome', C.outcomeRequired, 'Choose Win, Loss, or Draw for the match.')
    }
    return { ok: true, outcome: input.outcome, gameWins: 0, gameLosses: 0 }
  }

  const { games } = input
  // Never treated as a match-only entry (BACKEND_ARCHITECTURE §7).
  if (games.length === 0) {
    return fail('games', C.gamesRequired, 'Add at least one completed game.')
  }

  const fieldErrors: FieldErrors = {}
  let wins = 0
  let losses = 0
  let decidedReported = false
  games.forEach((game, i) => {
    if (wins === 2 || losses === 2) {
      // Only the first entry after the deciding game is reported.
      if (!decidedReported) {
        fieldErrors[`games.${i}`] = [
          { code: C.gamesAfterMatchDecided, message: 'The match was already decided.' },
        ]
        decidedReported = true
      }
      return
    }
    if (!isResult(game)) {
      fieldErrors[`games.${i}`] = [
        { code: C.invalidGameResult, message: 'Choose Win, Loss, or Draw.' },
      ]
      return
    }
    if (game === 'W') wins++
    if (game === 'L') losses++
  })
  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors }

  if (wins === losses && input.drawConfirmed !== true) {
    return fail(
      'drawConfirmed',
      C.drawConfirmationRequired,
      'Game wins are tied. Confirm the match ended in a draw.',
    )
  }
  const outcome: MatchOutcome = wins > losses ? 'W' : wins < losses ? 'L' : 'D'
  return { ok: true, outcome, gameWins: wins, gameLosses: losses }
}

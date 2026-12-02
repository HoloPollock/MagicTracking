import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { fieldErrorsSchema } from '../../../../shared/contracts/errors'
import {
  MATCH_FIELD_CODES as C,
  canAddGame,
  validateMatchResult,
} from '../../../../shared/domain/match-result'

const games = (games: string[], drawConfirmed?: boolean) =>
  validateMatchResult(
    drawConfirmed === undefined
      ? { mode: 'games', games }
      : { mode: 'games', games, drawConfirmed },
  )

/** The single field error `{ path: code }` of a failed result, or the result itself. */
function errorCodes(result: ReturnType<typeof validateMatchResult>) {
  if (result.ok) return result
  expect(fieldErrorsSchema.safeParse(result.fieldErrors).success).toBe(true)
  return Object.fromEntries(
    Object.entries(result.fieldErrors).map(([path, errors]) => [path, errors.map((e) => e.code)]),
  )
}

describe('field codes', () => {
  it('are the stable strings the API and logger rely on', () => {
    expect(C).toEqual({
      gamesRequired: 'games_required',
      invalidGameResult: 'invalid_game_result',
      gamesAfterMatchDecided: 'games_after_match_decided',
      drawConfirmationRequired: 'draw_confirmation_required',
      outcomeRequired: 'outcome_required',
      gamesNotAllowed: 'games_not_allowed',
    })
  })
})

describe('validateMatchResult: ordered games', () => {
  it.each([
    [['W', 'W'], 'W', 2, 0],
    [['L', 'L'], 'L', 0, 2],
    [['W'], 'W', 1, 0],
    [['L'], 'L', 0, 1],
    [['W', 'L', 'W'], 'W', 2, 1],
    [['D', 'D', 'W'], 'W', 1, 0],
    [['W', 'D', 'L', 'D', 'W'], 'W', 2, 1],
  ])('%j → %s', (sequence, outcome, gameWins, gameLosses) => {
    expect(games(sequence)).toEqual({ ok: true, outcome, gameWins, gameLosses })
  })

  it.each([[['W', 'W', 'D']], [['W', 'W', 'L']], [['L', 'L', 'W']]])(
    '%j → games_after_match_decided at games.2',
    (sequence) => {
      expect(errorCodes(games(sequence))).toEqual({ 'games.2': [C.gamesAfterMatchDecided] })
    },
  )

  it('reports only the first entry after the deciding game', () => {
    expect(errorCodes(games(['W', 'D', 'W', 'D', 'L']))).toEqual({
      'games.3': [C.gamesAfterMatchDecided],
    })
  })

  it('requires draw confirmation for tied game wins', () => {
    expect(errorCodes(games(['W', 'L']))).toEqual({ drawConfirmed: [C.drawConfirmationRequired] })
    expect(errorCodes(games(['W', 'L'], false))).toEqual({
      drawConfirmed: [C.drawConfirmationRequired],
    })
    expect(errorCodes(games(['D']))).toEqual({ drawConfirmed: [C.drawConfirmationRequired] })
  })

  it('derives a draw from tied game wins once confirmed', () => {
    expect(games(['W', 'L'], true)).toEqual({ ok: true, outcome: 'D', gameWins: 1, gameLosses: 1 })
    expect(games(['D'], true)).toEqual({ ok: true, outcome: 'D', gameWins: 0, gameLosses: 0 })
  })

  it('ignores a draw confirmation when one side has more wins', () => {
    expect(games(['W'], true)).toEqual({ ok: true, outcome: 'W', gameWins: 1, gameLosses: 0 })
  })

  it('rejects an empty sequence and never treats it as match-only', () => {
    expect(errorCodes(games([]))).toEqual({ games: [C.gamesRequired] })
    expect(errorCodes(games([], true))).toEqual({ games: [C.gamesRequired] })
  })

  it('rejects values other than W/L/D at their index', () => {
    expect(errorCodes(games(['X']))).toEqual({ 'games.0': [C.invalidGameResult] })
    expect(errorCodes(games(['W', 'w', 'L', '']))).toEqual({
      'games.1': [C.invalidGameResult],
      'games.3': [C.invalidGameResult],
    })
  })
})

describe('validateMatchResult: match only', () => {
  it.each(['W', 'L', 'D'])('outcome %s is valid, with no draw confirmation needed', (outcome) => {
    expect(validateMatchResult({ mode: 'match_only', outcome })).toEqual({
      ok: true,
      outcome,
      gameWins: 0,
      gameLosses: 0,
    })
  })

  it('requires an explicit W/L/D outcome', () => {
    expect(errorCodes(validateMatchResult({ mode: 'match_only' }))).toEqual({
      outcome: [C.outcomeRequired],
    })
    expect(errorCodes(validateMatchResult({ mode: 'match_only', outcome: 'X' }))).toEqual({
      outcome: [C.outcomeRequired],
    })
  })

  it('rejects game rows', () => {
    expect(
      errorCodes(validateMatchResult({ mode: 'match_only', outcome: 'W', games: ['W'] })),
    ).toEqual({ games: [C.gamesNotAllowed] })
  })
})

describe('canAddGame', () => {
  it.each([
    [[], true],
    [['W'], true],
    [['W', 'L', 'D'], true],
    [['D', 'D', 'D', 'W'], true],
    [['W', 'W'], false],
    [['L', 'D', 'L'], false],
  ])('%j → %s', (sequence, expected) => {
    expect(canAddGame(sequence)).toBe(expected)
  })
})

describe('shared/domain/match-result.ts boundaries', () => {
  it('imports only from shared/', () => {
    const source = readFileSync(
      new URL('../../../../shared/domain/match-result.ts', import.meta.url),
      'utf8',
    )
    const specifiers = [...source.matchAll(/(?:import|export)[^'"]*from\s+['"]([^'"]+)['"]/g)].map(
      (m) => m[1],
    )
    expect(specifiers).toEqual(['../contracts/errors'])
  })
})

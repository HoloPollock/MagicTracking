import { validateMatchResult, type GameResult } from '../../shared/domain/match-result'

/** Server rates are fractions in [0, 1]; round for display only (PRODUCT_DESIGN §8). No "%" suffix. */
export const percent = (rate: number) => (rate * 100).toFixed(1)

/** The word and colour tone for each result; the word means a result never relies on colour. */
/** "1 match", "14 matches": a count of matches with its noun. */
export const matchCount = (n: number) => `${n} ${n === 1 ? 'match' : 'matches'}`

export const RESULT_WORDS = { W: 'Win', L: 'Loss', D: 'Draw' } as const
export const RESULT_TONES = { W: 'win', L: 'loss', D: 'draw' } as const

/** Games scored as the shared rules count them, a tie as if confirmed so a level score reads "1–1". */
export function scoreGames(games: readonly GameResult[]) {
  const r = validateMatchResult({ mode: 'games', games, drawConfirmed: true })
  return r.ok ? { ...r, text: `${r.gameWins}–${r.gameLosses}` } : null
}

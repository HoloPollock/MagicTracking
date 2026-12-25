import { PLATFORMS, PLAY_CONTEXTS, PLAY_DRAW } from '../../shared/contracts/common'
import type { Match } from '../../shared/contracts/matches'
import { validateMatchResult, type GameResult } from '../../shared/domain/match-result'

/** Server rates are fractions in [0, 1]; round for display only (PRODUCT_DESIGN §8). No "%" suffix. */
export const percent = (rate: number) => (rate * 100).toFixed(1)

/** "1 match", "14 matches": a count of matches with its noun. */
export const matchCount = (n: number) => `${n} ${n === 1 ? 'match' : 'matches'}`

/** The word and colour tone for each result; the word means a result never relies on colour. */
export const RESULT_WORDS = { W: 'Win', L: 'Loss', D: 'Draw' } as const
export const RESULT_TONES = { W: 'win', L: 'loss', D: 'draw' } as const
/** SVG paths for the result icons: a check, a cross, and an equals sign. */
export const RESULT_ICONS = {
  W: 'M4 12.5 9.5 18 20 6.5',
  L: 'M6 6l12 12M18 6 6 18',
  D: 'M5 9h14M5 15h14',
} as const

/** Games scored as the shared rules count them, a tie as if confirmed so a level score reads "1–1". */
export function scoreGames(games: readonly GameResult[]) {
  const r = validateMatchResult({ mode: 'games', games, drawConfirmed: true })
  return r.ok ? { ...r, text: `${r.gameWins}–${r.gameLosses}` } : null
}

/** The labels of the optional details that are set, in form order. */
export const detailLabels = (m: Readonly<Pick<Match, 'platform' | 'playContext' | 'playDraw'>>) =>
  [
    m.platform && PLATFORMS[m.platform],
    m.playContext && PLAY_CONTEXTS[m.playContext],
    m.playDraw && PLAY_DRAW[m.playDraw],
  ].filter((label) => label !== null)

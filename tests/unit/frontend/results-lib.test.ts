import { describe, expect, it } from 'vitest'
import { percent, scoreGames } from '../../../src/lib/results'

describe('results display helpers', () => {
  it('rounds a rate to one decimal without a suffix', () => {
    expect(percent(2 / 3)).toBe('66.7')
    expect(percent(0)).toBe('0.0')
  })

  it('scores games, a level score as if the draw were confirmed', () => {
    expect(scoreGames(['W', 'L', 'W'])).toMatchObject({ outcome: 'W', text: '2–1' })
    expect(scoreGames(['W', 'L'])).toMatchObject({ outcome: 'D', text: '1–1' })
  })

  it('returns null for a game list the shared rules reject', () => {
    expect(scoreGames([])).toBeNull()
    expect(scoreGames(['W', 'W', 'W'])).toBeNull()
  })
})

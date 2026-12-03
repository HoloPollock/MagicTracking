import { describe, expect, it } from 'vitest'
import { assertSeedAllowed, seededMatches } from '../../../db/seed/seed'

describe('seed guard', () => {
  it('refuses without SEED_TARGET=dev', () => {
    expect(() => assertSeedAllowed({})).toThrow(/SEED_TARGET=dev/)
    expect(() => assertSeedAllowed({ SEED_TARGET: 'prod' })).toThrow(/SEED_TARGET=dev/)
  })

  it('refuses production even with the marker', () => {
    expect(() => assertSeedAllowed({ SEED_TARGET: 'dev', VERCEL_ENV: 'production' })).toThrow(
      /production/,
    )
    expect(() => assertSeedAllowed({ SEED_TARGET: 'dev', NODE_ENV: 'production' })).toThrow(
      /production/,
    )
  })

  it('allows a marked dev or preview target', () => {
    expect(() => assertSeedAllowed({ SEED_TARGET: 'dev', VERCEL_ENV: 'preview' })).not.toThrow()
  })
})

describe('seed matches', () => {
  it('all pass validateMatchResult and cover the required cases', () => {
    const matches = seededMatches()
    const games = matches.flatMap((m) => (m.result.mode === 'games' ? [m.result.games] : []))
    expect(matches.some((m) => m.result.mode === 'match_only')).toBe(true)
    expect(games.some((g) => g.length > 3)).toBe(true) // draws extending past three
    expect(games.some((g) => g.length === 1 && g[0] === 'W')).toBe(true) // 1–0 win
    expect(matches.some((m) => m.outcome === 'D')).toBe(true)
    expect(matches.some((m) => m.opponent === null)).toBe(true) // Unknown opponent
  })
})

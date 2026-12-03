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

  it('needs a DATABASE_URL whose host is local or explicitly confirmed', () => {
    const dev = { SEED_TARGET: 'dev' }
    expect(() => assertSeedAllowed(dev)).toThrow(/DATABASE_URL is not set/)
    const neon = 'postgres://u@ep-prod-123.neon.tech/db'
    expect(() => assertSeedAllowed({ ...dev, DATABASE_URL: neon })).toThrow(/SEED_DATABASE_HOST/)
    expect(
      assertSeedAllowed({
        ...dev,
        DATABASE_URL: neon,
        SEED_DATABASE_HOST: 'ep-prod-123.neon.tech',
      }),
    ).toBe('ep-prod-123.neon.tech')
    expect(
      assertSeedAllowed({ ...dev, DATABASE_URL: 'postgres://postgres@127.0.0.1:5432/x' }),
    ).toBe('127.0.0.1')
  })

  it('checks the host pg actually connects to, including a ?host= override', () => {
    const dev = { SEED_TARGET: 'dev' }
    expect(() =>
      assertSeedAllowed({
        ...dev,
        DATABASE_URL: 'postgres://u@localhost/db?host=ep-prod.neon.tech',
      }),
    ).toThrow(/Refusing to seed ep-prod\.neon\.tech/)
    expect(() =>
      assertSeedAllowed({ ...dev, DATABASE_URL: 'postgres://u@/db?host=/var/run/postgresql' }),
    ).toThrow(/no TCP host/)
  })

  it('allows a marked dev or preview target', () => {
    expect(() =>
      assertSeedAllowed({
        SEED_TARGET: 'dev',
        VERCEL_ENV: 'preview',
        DATABASE_URL: 'postgres://postgres@localhost/x',
      }),
    ).not.toThrow()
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

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { WILSON_Z, summarizeRecord } from '../../../../shared/domain/record-summary'

const record = (wins: number, losses: number, draws = 0) => summarizeRecord({ wins, losses, draws })

describe('summarizeRecord', () => {
  it('uses exactly the agreed z', () => {
    expect(WILSON_Z).toBe(1.959963984540054)
  })

  it('6–3–1: rate and interval exclude the draw (PRODUCT_DESIGN §8 example)', () => {
    const s = record(6, 3, 1)
    expect(s).toMatchObject({ wins: 6, losses: 3, draws: 1, total: 10, decisive: 9 })
    expect(s.winRate).toBeCloseTo(0.6666667, 6)
    expect(s.ciLower).toBeCloseTo(0.3542, 4)
    expect(s.ciUpper).toBeCloseTo(0.8794, 4)
  })

  it.each([
    [0, 0],
    [0, 4],
  ])('0–0–%i draws only: no estimate (null, never 0%%)', (_, draws) => {
    expect(record(0, 0, draws)).toEqual({
      wins: 0,
      losses: 0,
      draws,
      total: draws,
      decisive: 0,
      winRate: null,
      ciLower: null,
      ciUpper: null,
    })
  })

  it('1–0–0: rate 1, lower ≈ 0.2065, upper 1', () => {
    const s = record(1, 0)
    expect(s.winRate).toBe(1)
    expect(s.ciLower).toBeCloseTo(0.2065, 4)
    expect(s.ciUpper).toBeCloseTo(1, 12)
  })

  it('0–1–0: rate 0, lower 0, upper ≈ 0.7935', () => {
    const s = record(0, 1)
    expect(s.winRate).toBe(0)
    expect(s.ciLower).toBeCloseTo(0, 12)
    expect(s.ciUpper).toBeCloseTo(0.7935, 4)
  })

  it('10–0–0 and 0–10–0 are mirror images', () => {
    const allWins = record(10, 0)
    expect(allWins.ciUpper).toBeCloseTo(1, 12)
    expect(allWins.ciLower).toBeCloseTo(0.7225, 4)
    const allLosses = record(0, 10)
    expect(allLosses.ciLower).toBeCloseTo(0, 12)
    expect(allLosses.ciUpper).toBeCloseTo(1 - (allWins.ciLower ?? NaN), 12)
  })

  it('50–50–0: rate 0.5 with an interval symmetric about 0.5', () => {
    const s = record(50, 50)
    expect(s.winRate).toBe(0.5)
    expect((s.ciLower ?? NaN) + (s.ciUpper ?? NaN)).toBeCloseTo(1, 12)
  })

  it('adding draws never changes the rate or either bound', () => {
    for (const [w, l] of [
      [6, 3],
      [1, 0],
      [0, 7],
      [13, 21],
    ] as const) {
      const { winRate, ciLower, ciUpper } = record(w, l)
      for (const draws of [1, 5, 100]) {
        expect(record(w, l, draws)).toMatchObject({ winRate, ciLower, ciUpper })
      }
    }
  })

  it('keeps 0 ≤ lower ≤ rate ≤ upper ≤ 1 for every record with N = 1…200', () => {
    for (let n = 1; n <= 200; n++) {
      for (let w = 0; w <= n; w++) {
        const { winRate, ciLower, ciUpper } = record(w, n - w)
        if (winRate === null || ciLower === null || ciUpper === null) throw new Error('null')
        expect(ciLower).toBeGreaterThanOrEqual(0)
        expect(ciLower).toBeLessThanOrEqual(winRate)
        expect(ciUpper).toBeGreaterThanOrEqual(winRate)
        expect(ciUpper).toBeLessThanOrEqual(1)
      }
    }
  })

  it.each([
    [{ wins: -1, losses: 0, draws: 0 }],
    [{ wins: 0, losses: 1.5, draws: 0 }],
    [{ wins: 0, losses: 0, draws: Number.NaN }],
    [{ wins: Infinity, losses: 0, draws: 0 }],
  ])('throws on a negative or non-integer count: %j', (counts) => {
    expect(() => summarizeRecord(counts)).toThrow(RangeError)
  })
})

describe('shared/domain/record-summary.ts boundaries', () => {
  it('imports nothing', () => {
    const source = readFileSync(
      new URL('../../../../shared/domain/record-summary.ts', import.meta.url),
      'utf8',
    )
    expect(source).not.toMatch(/\bimport\b|\bfrom\s+['"]/)
  })
})

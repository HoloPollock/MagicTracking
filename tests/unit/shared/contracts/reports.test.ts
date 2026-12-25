import { describe, expect, it } from 'vitest'
import { PLATFORMS, PLAY_CONTEXTS } from '../../../../shared/contracts/common'
import {
  matchupRowSchema,
  matchupsQuerySchema,
  playersResponseSchema,
  reportFiltersSchema,
} from '../../../../shared/contracts/reports'

describe('reportFiltersSchema', () => {
  it('defaults to the viewer’s own matches', () => {
    expect(reportFiltersSchema.parse({})).toEqual({ view: 'my' })
  })

  it('accepts every filter, and Unknown as an opponent', () => {
    expect(
      reportFiltersSchema.safeParse({
        view: 'team',
        player: 'm1',
        format: 'pioneer',
        deck: 'd1',
        ownArchetype: 'a1',
        opponentArchetype: 'unknown',
      }).success,
    ).toBe(true)
  })

  it('platform and context take each recorded value, or not_set', () => {
    for (const platform of [...Object.keys(PLATFORMS), 'not_set']) {
      expect(reportFiltersSchema.parse({ platform })).toEqual({ view: 'my', platform })
    }
    for (const context of [...Object.keys(PLAY_CONTEXTS), 'not_set']) {
      expect(reportFiltersSchema.parse({ context })).toEqual({ view: 'my', context })
    }
  })

  it.each([
    ['an unknown view', { view: 'everyone' }],
    ['an unknown format', { format: 'legacy' }],
    ['a player filter on the own view', { player: 'm1' }],
    ['an empty id', { view: 'team', deck: '' }],
    ['an unknown platform', { platform: 'mtgo' }],
    ['an empty platform', { platform: '' }],
    ['a play context as the platform', { platform: 'testing' }],
    ['an unknown context', { context: 'casual' }],
    ['an empty context', { context: '' }],
  ])('rejects %s', (_, value) => {
    expect(reportFiltersSchema.safeParse(value).success).toBe(false)
  })
})

describe('matchups and players contracts', () => {
  const counts = { wins: 1, losses: 1, draws: 0, total: 2, decisive: 2 }

  it('allowlists groupBy', () => {
    for (const groupBy of ['deck', 'ownArchetype', 'opponentArchetype']) {
      expect(matchupsQuerySchema.safeParse({ groupBy }).success).toBe(true)
    }
    for (const groupBy of ['player', 'format', '', undefined]) {
      expect(matchupsQuerySchema.safeParse({ groupBy }).success).toBe(false)
    }
  })

  it('matchup rows carry a rate but never an interval', () => {
    const row = { group: { kind: 'unknown' }, ...counts, winRate: 0.5 }
    const deckRow = { ...row, group: { kind: 'deck', id: 'd1', name: 'Burn', format: 'modern' } }
    expect(matchupRowSchema.safeParse(deckRow).success).toBe(true)
    expect(
      matchupRowSchema.safeParse({ ...deckRow, group: { kind: 'deck', id: 'd1', name: 'Burn' } })
        .success,
    ).toBe(false)
    expect(matchupRowSchema.safeParse(row).success).toBe(true)
    expect(matchupRowSchema.safeParse({ ...row, winRate: null }).success).toBe(true)
    expect(matchupRowSchema.safeParse({ ...row, ciLower: 0.1 }).success).toBe(false)
    expect(
      matchupRowSchema.safeParse({ ...row, group: { kind: 'unknown', id: 'a1' } }).success,
    ).toBe(false)
  })

  it('player rows carry the summary and a former-member flag, nothing else', () => {
    const summary = { ...counts, winRate: 0.5, ciLower: 0.1, ciUpper: 0.9 }
    const player = { membershipId: 'm1', displayName: 'Sam', formerMember: true }
    const excludedTeammateGames = 0
    expect(
      playersResponseSchema.safeParse({ rows: [{ player, summary }], excludedTeammateGames })
        .success,
    ).toBe(true)
    expect(
      playersResponseSchema.safeParse({
        rows: [{ player: { ...player, userId: 'u1' }, summary }],
        excludedTeammateGames,
      }).success,
    ).toBe(false)
  })
})

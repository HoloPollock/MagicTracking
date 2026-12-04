import { describe, expect, it } from 'vitest'
import { reportFiltersSchema } from '../../../../shared/contracts/reports'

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

  it.each([
    ['an unknown view', { view: 'everyone' }],
    ['an unknown format', { format: 'legacy' }],
    ['a player filter on the own view', { player: 'm1' }],
    ['an empty id', { view: 'team', deck: '' }],
  ])('rejects %s', (_, value) => {
    expect(reportFiltersSchema.safeParse(value).success).toBe(false)
  })
})

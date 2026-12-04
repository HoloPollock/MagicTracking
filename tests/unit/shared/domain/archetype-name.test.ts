import { describe, expect, it } from 'vitest'
import { normalizeArchetypeName } from '../../../../shared/domain/archetype-name'

describe('normalizeArchetypeName', () => {
  it.each([
    ['Burn', 'burn'],
    ['  Mono  Red\tBurn ', 'mono red burn'],
    ['UW Control', 'uw control'],
  ])('%j → %j', (input, expected) => {
    expect(normalizeArchetypeName(input)).toBe(expected)
  })

  it('keeps punctuation and accents: only spacing and case are ignored', () => {
    expect(normalizeArchetypeName('Rakdos-Midrange')).not.toBe(
      normalizeArchetypeName('Rakdos Midrange'),
    )
    expect(normalizeArchetypeName('Élan')).toBe('élan')
  })
})

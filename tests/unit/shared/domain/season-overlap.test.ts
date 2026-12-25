import { describe, expect, it } from 'vitest'
import { findSeasonOverlap } from '../../../../shared/domain/season-overlap'

// The Modern seasons of docs/seasons/SEASONS.md, out of order on purpose.
const spring = { name: 'Spring', startsOn: '2027-03-01', endsOn: '2027-04-30' }
const summer = { name: 'Summer', startsOn: '2027-06-01', endsOn: null }
const winter = { name: 'Winter', startsOn: '2027-01-04', endsOn: null }
const all = [summer, spring, winter]
const overlap = (startsOn: string, endsOn: string | null = null, others = all) => {
  const found = findSeasonOverlap({ startsOn, endsOn }, others)
  return found && `${found.field} ${found.season.name}`
}

describe('findSeasonOverlap', () => {
  it('blames the first day when it falls inside another season, both ends included', () => {
    expect(overlap('2027-04-15')).toBe('startsOn Spring')
    expect(overlap('2027-04-30')).toBe('startsOn Spring')
    expect(overlap('2027-05-01')).toBeNull()
    // The last day clashes too; the first day is named.
    expect(overlap('2027-04-15', '2027-07-01')).toBe('startsOn Spring')
  })

  it('refuses the same first day, open season or not', () => {
    expect(overlap('2027-03-01', '2027-03-01')).toBe('startsOn Spring')
    expect(overlap('2027-06-01')).toBe('startsOn Summer')
  })

  it('blames the last day when it reaches the next season, naming the first one it meets', () => {
    expect(overlap('2027-05-01', '2027-06-01')).toBe('endsOn Summer')
    expect(overlap('2027-05-01', '2027-05-31')).toBeNull()
    expect(overlap('2027-02-01', '2027-07-01')).toBe('endsOn Spring')
  })

  it('an open season makes room for a later one, before or after it', () => {
    expect(overlap('2027-02-01')).toBeNull() // inside open Winter, which then ends 31 January
    expect(overlap('2026-12-01')).toBeNull()
    expect(overlap('2027-08-01', '2027-08-31')).toBeNull()
    expect(overlap('2027-01-01', null, [])).toBeNull()
  })
})

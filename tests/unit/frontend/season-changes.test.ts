import { describe, expect, it } from 'vitest'
import { datesEffect, deleteEffect, lastDayOf } from '../../../src/lib/seasonChanges'
import { buildSeason } from '../../builders/seasons'

const season = (name: string, startsOn: string, endsOn: string | null, lastDay = endsOn) =>
  buildSeason({
    id: `5ea50000-0000-4000-8000-0000000000${startsOn.slice(5, 7)}`,
    name,
    startsOn,
    endsOn,
    lastDay,
  })
const winter = season('Winter', '2027-01-04', null, '2027-02-28')
const spring = season('Spring', '2027-03-01', '2027-04-30')
const summer = season('Summer', '2027-06-01', null)
const all = [summer, spring, winter]
const plain = (text: string | null) => text?.replaceAll('\u00a0', ' ')
const dates = (startsOn: string, endsOn: string | null, seasons = all, edited = spring) =>
  plain(datesEffect(edited, { startsOn, endsOn }, seasons))

describe('the last day', () => {
  it.each([
    ['its own', '2027-04-30', summer, '2027-04-30'],
    ['the day before the next season, when sooner', '2027-07-01', summer, '2027-05-31'],
    ['the day before the next season, when it has none', null, summer, '2027-05-31'],
    ['none, when it is the last and open', null, undefined, null],
  ])('is %s', (_, endsOn, next, day) => {
    expect(lastDayOf(endsOn, next)).toBe(day)
  })
})

describe('changing dates', () => {
  it('has no effect when neither date changes', () => {
    expect(dates('2027-03-01', '2027-04-30')).toBeUndefined()
  })

  it.each([
    [
      'the season before gains days',
      dates('2027-03-08', '2027-04-30'),
      'Spring will run 8 Mar – 30 Apr 2027 instead of 1 Mar – 30 Apr 2027. Winter will run through 7 Mar 2027.',
    ],
    [
      'no other season changes',
      dates('2027-03-01', '2027-04-15'),
      'Spring will run 1 Mar – 15 Apr 2027 instead of 1 Mar – 30 Apr 2027.',
    ],
    [
      'it runs until the next one',
      dates('2027-03-01', null),
      'Spring will run 1 Mar – 31 May 2027 instead of 1 Mar – 30 Apr 2027.',
    ],
    [
      'it runs with no last day',
      dates('2027-03-01', null, [spring]),
      'Spring will run from 1 Mar 2027 with no last day instead of 1 Mar – 30 Apr 2027.',
    ],
    [
      'the days it covers stay the same',
      dates('2027-01-04', '2027-02-28', all, winter),
      'Winter will still run 4 Jan – 28 Feb 2027.',
    ],
    [
      'it moves past the next season',
      dates('2027-07-01', '2027-07-31'),
      'Spring will run 1 Jul – 31 Jul 2027 instead of 1 Mar – 30 Apr 2027. Summer will run through 30 Jun 2027. Winter will run through 31 May 2027.',
    ],
    [
      'it moves before the only other season',
      dates('2026-11-01', '2026-11-30', [spring, winter]),
      'Spring will run 1 Nov – 30 Nov 2026 instead of 1 Mar – 30 Apr 2027. Winter will run with no last day.',
    ],
  ])('says when %s', (_, says, expected) => {
    expect(says).toBe(expected)
  })
})

describe('deleting', () => {
  it.each([
    [
      'the open season before it runs on to the next',
      spring,
      all,
      "Winter has no last day, so it will run through 31 May 2027 and count Spring's matches.",
    ],
    [
      'the open season before it runs on with no end',
      spring,
      [spring, winter],
      "Winter has no last day, so it will keep running and count Spring's matches.",
    ],
    [
      'the season before it has its own last day',
      summer,
      all,
      'Its matches will count only when results show all seasons.',
    ],
    [
      'there is no season before it',
      winter,
      all,
      'Its matches will count only when results show all seasons.',
    ],
  ])('says when %s', (_, deleted, seasons, expected) => {
    expect(plain(deleteEffect(deleted, seasons))).toBe(expected)
  })
})

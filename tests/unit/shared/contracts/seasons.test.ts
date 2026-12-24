import { describe, expect, it } from 'vitest'
import {
  createSeasonRequestSchema,
  deleteSeasonRequestSchema,
  editSeasonRequestSchema,
  listSeasonsResponseSchema,
  SEASON_NAME_MAX,
  timeZoneSettingSchema,
} from '../../../../shared/contracts/seasons'

const create = { format: 'modern', name: 'Spring', startsOn: '2027-03-01' }
const edit = { name: 'Spring', startsOn: '2027-03-01', endsOn: '2027-04-30', version: 1 }
const season = {
  id: 's1',
  format: 'modern',
  name: 'Winter',
  startsOn: '2027-01-04',
  endsOn: null,
  lastDay: '2027-02-28',
  status: 'ended',
  version: 0,
}

describe('season requests (#640)', () => {
  it('create: trims the name; the last day is optional, may be null, and may be the first day', () => {
    expect(createSeasonRequestSchema.parse({ ...create, name: ' Spring ' })).toEqual(create)
    for (const endsOn of [null, '2027-03-01', '2027-04-30']) {
      expect(createSeasonRequestSchema.parse({ ...create, endsOn })).toEqual({ ...create, endsOn })
    }
  })

  it.each([
    { name: ' ' },
    { name: 'x'.repeat(SEASON_NAME_MAX + 1) },
    { startsOn: '2027-02-29' },
    { startsOn: '0000-01-01' },
    { startsOn: '2027-03-01T00:00:00Z' },
    { startsOn: undefined },
    { endsOn: '' },
    { teamId: 't1' },
  ])('create and edit refuse %o', (bad) => {
    expect(createSeasonRequestSchema.safeParse({ ...create, ...bad }).success).toBe(false)
    expect(editSeasonRequestSchema.safeParse({ ...edit, ...bad }).success).toBe(false)
  })

  it('a last day before the first day is an error on endsOn, for create and edit', () => {
    for (const result of [
      createSeasonRequestSchema.safeParse({ ...create, endsOn: '2027-02-28' }),
      editSeasonRequestSchema.safeParse({ ...edit, endsOn: '2027-02-28' }),
    ]) {
      expect(result.error?.issues.map((i) => i.path)).toEqual([['endsOn']])
    }
  })

  it('create needs a known format', () => {
    for (const format of [undefined, 'legacy']) {
      expect(createSeasonRequestSchema.safeParse({ ...create, format }).success).toBe(false)
    }
  })

  it('edit needs a version and an explicit last day, and never takes a format', () => {
    expect(editSeasonRequestSchema.parse({ ...edit, endsOn: null })).toEqual({
      ...edit,
      endsOn: null,
    })
    for (const bad of [{ endsOn: undefined }, { version: undefined }, { format: 'modern' }]) {
      expect(editSeasonRequestSchema.safeParse({ ...edit, ...bad }).success).toBe(false)
    }
  })

  it('delete needs only the version', () => {
    expect(deleteSeasonRequestSchema.safeParse({ version: 0 }).success).toBe(true)
    expect(deleteSeasonRequestSchema.safeParse({}).success).toBe(false)
  })

  it('the timezone is one non-empty name', () => {
    expect(timeZoneSettingSchema.safeParse({ timeZone: 'America/Vancouver' }).success).toBe(true)
    for (const timeZone of ['', null, undefined, 'x'.repeat(65)]) {
      expect(timeZoneSettingSchema.safeParse({ timeZone }).success).toBe(false)
    }
  })
})

describe('season list response (#640)', () => {
  const parses = (over: object, timeZone: string | null = 'America/Vancouver') =>
    listSeasonsResponseSchema.safeParse({ timeZone, seasons: [{ ...season, ...over }] }).success

  it('accepts a team without a timezone, and each status', () => {
    expect(listSeasonsResponseSchema.safeParse({ timeZone: null, seasons: [] }).success).toBe(true)
    for (const status of ['upcoming', 'running', 'ended']) expect(parses({ status })).toBe(true)
    expect(parses({ lastDay: null })).toBe(true)
  })

  it('refuses a missing lastDay, status or version, an unknown status, and extra fields', () => {
    for (const bad of [
      { lastDay: undefined },
      { status: undefined },
      { version: undefined },
      { status: 'open' },
      { createdBy: 'm1' },
    ]) {
      expect(parses(bad)).toBe(false)
    }
  })
})

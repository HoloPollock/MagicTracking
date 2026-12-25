import { afterEach, describe, expect, it, vi } from 'vitest'
import { browserTimeZone, formatDays, timeZoneNames, todayIn } from '../../../src/lib/seasonDates'

const plain = (text: string) => text.replaceAll('\u00a0', ' ')

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('season dates', () => {
  it.each(['America/Los_Angeles', 'UTC', 'Pacific/Kiritimati'])(
    'read the same in a browser in %s',
    async (zone) => {
      vi.stubEnv('TZ', zone)
      vi.resetModules() // the formatters are built on import, so import them in this timezone
      const { dayBefore, formatDay } = await import('../../../src/lib/seasonDates')
      expect(plain(formatDay('2027-03-01'))).toBe('1 Mar 2027')
      expect(dayBefore('2027-03-01')).toBe('2027-02-28')
    },
  )

  it('show the year once, or twice when it changes', () => {
    expect(plain(formatDays('2027-03-01', '2027-04-30'))).toBe('1 Mar – 30 Apr 2027')
    expect(plain(formatDays('2026-12-01', '2027-01-15'))).toBe('1 Dec 2026 – 15 Jan 2027')
    expect(plain(formatDays('2027-03-01', '2027-03-01'))).toBe('1 Mar 2027')
  })

  it("work out today in the team's timezone, not the browser's", () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-03-15T05:00:00Z') })
    expect(todayIn('America/Vancouver')).toBe('2027-03-14')
    expect(todayIn('Asia/Tokyo')).toBe('2027-03-15')
  })

  it('fall back to UTC for a timezone this browser does not know', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-03-15T05:00:00Z') })
    expect(todayIn('Mars/Olympus_Mons')).toBe('2027-03-15')
  })
})

describe('timezone choices', () => {
  const browserGives = (timeZone: string | undefined) =>
    vi
      .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockReturnValue({ timeZone } as Intl.ResolvedDateTimeFormatOptions)

  it.each([[undefined], ['Etc/Unknown']])('has no browser timezone when it gives %s', (zone) => {
    browserGives(zone)
    expect(browserTimeZone()).toBe('')
  })

  it("always offers the browser's own, once", () => {
    expect(timeZoneNames('Etc/Made_Up')).toContain('Etc/Made_Up')
    const names = timeZoneNames('America/Vancouver')
    expect(names.filter((z) => z === 'America/Vancouver')).toHaveLength(1)
    expect(timeZoneNames('')).not.toContain('')
  })
})

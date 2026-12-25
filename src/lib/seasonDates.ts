/** Days are `YYYY-MM-DD`, read and shown in UTC, so the browser's timezone never moves them. */
const dayMonth = { day: 'numeric', month: 'short', timeZone: 'UTC' } as const
const short = new Intl.DateTimeFormat('en-GB', dayMonth)
const full = new Intl.DateTimeFormat('en-GB', { ...dayMonth, year: 'numeric' })
const show = (format: Intl.DateTimeFormat, day: string) =>
  format.format(new Date(day)).replaceAll(' ', '\u00a0')

/** "1 Jun 2027" */
export const formatDay = (day: string) => show(full, day)

/** "1 Mar – 30 Apr 2027", or "1 Dec 2026 – 15 Jan 2027" across years. */
export function formatDays(first: string, last: string) {
  if (first === last) return formatDay(first)
  const sameYear = first.slice(0, 4) === last.slice(0, 4)
  return `${show(sameYear ? short : full, first)} – ${formatDay(last)}`
}

export const dayBefore = (day: string) =>
  new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10)

/** Today's `YYYY-MM-DD` in a timezone, or in UTC when this browser doesn't know the timezone. */
export function todayIn(timeZone: string) {
  try {
    return new Intl.DateTimeFormat('sv-SE', { timeZone }).format(Date.now())
  } catch {
    return new Date().toISOString().slice(0, 10)
  }
}

/** The browser's timezone name, or '' when it gives none. */
export function browserTimeZone() {
  const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone
  return !zone || zone === 'Etc/Unknown' ? '' : zone
}

/** Every timezone the browser can name, with `own`, which some browsers leave out (such as UTC). */
export const timeZoneNames = (own: string) =>
  [...new Set([...Intl.supportedValuesOf('timeZone'), ...(own ? [own] : [])])].sort()

/** "America/New York" */
export const formatTimeZone = (timeZone: string) => timeZone.replaceAll('_', ' ')

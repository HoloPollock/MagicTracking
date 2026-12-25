const dayMonth = { day: 'numeric', month: 'short', timeZone: 'UTC' } as const
const short = new Intl.DateTimeFormat('en-GB', dayMonth)
const full = new Intl.DateTimeFormat('en-GB', { ...dayMonth, year: 'numeric' })
const show = (format: Intl.DateTimeFormat, day: string) =>
  format.format(new Date(day)).replaceAll(' ', '\u00a0')

export const formatDay = (day: string) => show(full, day)

export function formatDays(first: string, last: string) {
  if (first === last) return formatDay(first)
  const sameYear = first.slice(0, 4) === last.slice(0, 4)
  return `${show(sameYear ? short : full, first)} – ${formatDay(last)}`
}

export const dayBefore = (day: string) =>
  new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10)

export function todayIn(timeZone: string) {
  try {
    return new Intl.DateTimeFormat('sv-SE', { timeZone }).format(Date.now())
  } catch {
    return new Date().toISOString().slice(0, 10)
  }
}

export function browserTimeZone() {
  const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone
  return !zone || zone === 'Etc/Unknown' ? '' : zone
}

export const timeZoneNames = (own: string) =>
  [...new Set([...Intl.supportedValuesOf('timeZone'), ...(own ? [own] : [])])].sort()

export const formatTimeZone = (timeZone: string) => timeZone.replaceAll('_', ' ')

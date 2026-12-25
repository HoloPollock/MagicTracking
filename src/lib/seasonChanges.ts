import type { Season } from '../../shared/contracts/seasons'
import { dayBefore, formatDay, formatDays } from './seasonDates'

type Dates = Pick<Season, 'startsOn' | 'endsOn'>

/** The real last day, as the server works it out: the season's own, or the day before the next one. */
export const lastDayOf = (endsOn: string | null, next: Dates | undefined): string | null =>
  [endsOn, next && dayBefore(next.startsOn)].filter((day) => !!day).sort()[0] ?? null

export const latestFirst = (seasons: readonly Season[]) =>
  [...seasons].sort((a, b) => (a.startsOn < b.startsOn ? 1 : -1))

export const nextAfter = (startsOn: string, seasons: readonly Season[]) =>
  latestFirst(seasons)
    .filter((s) => s.startsOn > startsOn)
    .at(-1)

/** The seasons whose last day moves when a format's seasons become `after`, with the new last day. */
function regrouped(before: readonly Season[], after: readonly Season[]): Season[] {
  return latestFirst(after)
    .map((s, i, sorted) => ({ ...s, lastDay: lastDayOf(s.endsOn, sorted[i - 1]) }))
    .filter((s) => before.some((b) => b.id === s.id && b.lastDay !== s.lastDay))
}

const others = (season: Season, seasons: readonly Season[]) =>
  seasons.filter((s) => s.id !== season.id)

const run = (startsOn: string, lastDay: string | null) =>
  lastDay ? formatDays(startsOn, lastDay) : `from ${formatDay(startsOn)} with no last day`

/** What new dates do, or null when neither changes. `inFormat` is every season in its format. */
export function datesEffect(
  season: Season,
  { startsOn, endsOn }: Dates,
  inFormat: readonly Season[],
): string | null {
  if (startsOn === season.startsOn && endsOn === season.endsOn) return null
  const rest = others(season, inFormat)
  const was = run(season.startsOn, season.lastDay)
  const willBe = run(startsOn, lastDayOf(endsOn, nextAfter(startsOn, rest)))
  const own =
    was === willBe
      ? `${season.name} will still run ${was}.`
      : `${season.name} will run ${willBe} instead of ${was}.`
  const moved = regrouped(rest, [...rest, { ...season, startsOn, endsOn }]).map((s) =>
    s.lastDay
      ? `${s.name} will run through ${formatDay(s.lastDay)}.`
      : `${s.name} will run with no last day.`,
  )
  return [own, ...moved].join(' ')
}

/** Where a deleted season's matches count afterwards. */
export function deleteEffect(season: Season, inFormat: readonly Season[]): string {
  const rest = others(season, inFormat)
  const [heir] = regrouped(rest, rest)
  if (!heir) return 'Its matches will count only when results show all seasons.'
  const until = heir.lastDay ? `run through ${formatDay(heir.lastDay)}` : 'keep running'
  return `${heir.name} has no last day, so it will ${until} and count ${season.name}'s matches.`
}

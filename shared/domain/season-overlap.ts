/** Calendar days as `YYYY-MM-DD`, so comparing the strings compares the days. */
export type SeasonDates = { startsOn: string; endsOn: string | null }

/**
 * The one overlap rule (docs/seasons/SEASONS.md): sorted by first day, each season's last day set by
 * an admin is before the next first day. An open season never overlaps a later one; it ends the day
 * before. `others` are the team's other seasons in the format (leave out the one being edited).
 * Returns the season that `dates` meet and the field that has to change, or null when they fit.
 */
export function findSeasonOverlap<S extends SeasonDates>(
  dates: SeasonDates,
  others: readonly S[],
): { field: 'startsOn' | 'endsOn'; season: S } | null {
  const { startsOn, endsOn } = dates
  const sorted = [...others].sort((a, b) => (a.startsOn < b.startsOn ? -1 : 1))
  const covering = sorted.find(
    (o) =>
      o.startsOn === startsOn ||
      (o.startsOn < startsOn && o.endsOn !== null && o.endsOn >= startsOn),
  )
  if (covering) return { field: 'startsOn', season: covering }
  const next = sorted.find((o) => o.startsOn > startsOn)
  return next && endsOn !== null && endsOn >= next.startsOn
    ? { field: 'endsOn', season: next }
    : null
}

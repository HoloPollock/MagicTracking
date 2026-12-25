import { sql } from 'drizzle-orm'
import { season } from '../schema/seasons'

/**
 * The real last day (docs/seasons/SEASONS.md): worked out on every read, never stored. It looks at
 * the format's next season, so select it over all of the team's seasons, then pick one.
 */
export const seasonLastDay = sql<string | null>`least(${season.endsOn}, lead(${season.startsOn})
  over (partition by ${season.teamId}, ${season.format} order by ${season.startsOn}) - 1)`

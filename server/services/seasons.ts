import { asc, desc, eq, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { Format } from '../../shared/contracts/common'
import type { ListSeasonsResponse, Season } from '../../shared/contracts/seasons'
import { seasonLastDay } from '../db/queries/season-last-day'
import { season } from '../db/schema/seasons'
import { team } from '../db/schema/team'
import type { Db } from '../db/types'
import type { ResolvedMembership } from '../policies/membership'

const today = sql`(now() at time zone ${team.timeZone})::date`

/** Each format's seasons, latest first day first. */
async function readSeasons(db: Db, teamId: string): Promise<Season[]> {
  const rows = await db
    .select({
      id: season.id,
      format: season.format,
      name: season.name,
      startsOn: season.startsOn,
      endsOn: season.endsOn,
      lastDay: sql<string | null>`${seasonLastDay}::text`,
      status: sql<Season['status']>`case when ${season.startsOn} > ${today} then 'upcoming'
        when ${seasonLastDay} < ${today} then 'ended' else 'running' end`,
      version: season.version,
    })
    .from(season)
    .innerJoin(team, eq(team.id, season.teamId))
    .where(eq(season.teamId, teamId))
    .orderBy(asc(season.format), desc(season.startsOn))
  return rows.map((r) => ({ ...r, format: r.format as Format }))
}

/** `GET /seasons`: any member. */
export async function listSeasons(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
): Promise<ListSeasonsResponse> {
  const [t] = await db
    .select({ timeZone: team.timeZone })
    .from(team)
    .where(eq(team.id, viewer.teamId))
  return { timeZone: t?.timeZone ?? null, seasons: await readSeasons(db, viewer.teamId) }
}

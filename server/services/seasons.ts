import { and, asc, desc, eq, ne, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { isPathId, type Format } from '../../shared/contracts/common'
import {
  SEASON_OVERLAP,
  TIME_ZONE_REQUIRED,
  TIME_ZONE_UNKNOWN,
  type CreateSeasonRequest,
  type EditSeasonRequest,
  type ListSeasonsResponse,
  type Season,
  type TimeZoneSetting,
} from '../../shared/contracts/seasons'
import { findSeasonOverlap, type SeasonDates } from '../../shared/domain/season-overlap'
import { season } from '../db/schema/seasons'
import { team } from '../db/schema/team'
import type { Db } from '../db/types'
import type { ResolvedMembership } from '../policies/membership'
import { canManageSeasons } from '../policies/permissions'
import { AppError, fieldError, notFound } from '../utils/errors'

/** The real last day (docs/seasons/SEASONS.md): worked out on every read, never stored. */
const lastDay = sql`least(${season.endsOn}, lead(${season.startsOn})
  over (partition by ${season.format} order by ${season.startsOn}) - 1)`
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
      lastDay: sql<string | null>`${lastDay}::text`,
      status: sql<Season['status']>`case when ${season.startsOn} > ${today} then 'upcoming'
        when ${lastDay} < ${today} then 'ended' else 'running' end`,
      version: season.version,
    })
    .from(season)
    .innerJoin(team, eq(team.id, season.teamId))
    .where(eq(season.teamId, teamId))
    .orderBy(asc(season.format), desc(season.startsOn))
  return rows.map((r) => ({ ...r, format: r.format as Format }))
}

async function readSeason(tx: Db, teamId: string, id: string): Promise<Season> {
  const saved = (await readSeasons(tx, teamId)).find((s) => s.id === id)
  if (!saved) throw new Error('a season written in this transaction is missing')
  return saved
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

function assertAdmin(viewer: ResolvedMembership) {
  if (!canManageSeasons(viewer)) {
    throw new AppError('forbidden', 'Only admins can manage seasons.')
  }
}

/**
 * Create, edit, and delete take this lock first, so two admins' writes run one after the other and the
 * second sees the first's change. Not `FOR UPDATE`: that would block logging a match, whose
 * foreign key takes a `FOR KEY SHARE` lock on the team.
 */
async function lockTeam(tx: Db, viewer: ResolvedMembership) {
  const [t] = await tx
    .select({ timeZone: team.timeZone })
    .from(team)
    .where(eq(team.id, viewer.teamId))
    .for('no key update')
  return t
}

/** 422 `season_overlap` when the dates meet another of the team's seasons in the format. */
async function checkOverlap(
  tx: Db,
  teamId: string,
  format: string,
  dates: SeasonDates,
  editedId?: string,
) {
  const others = await tx
    .select({ name: season.name, startsOn: season.startsOn, endsOn: season.endsOn })
    .from(season)
    .where(
      and(
        eq(season.teamId, teamId),
        eq(season.format, format),
        editedId === undefined ? undefined : ne(season.id, editedId),
      ),
    )
  const overlap = findSeasonOverlap(dates, others)
  if (!overlap) return
  const { name, startsOn, endsOn } = overlap.season
  const range = endsOn ? `${startsOn} to ${endsOn}` : `from ${startsOn}`
  throw fieldError(overlap.field, SEASON_OVERLAP, `These dates overlap ${name} (${range}).`)
}

/** `POST /seasons` (admins). Starting a season never edits the one before it. */
export async function createSeason(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
  input: CreateSeasonRequest,
): Promise<Season> {
  assertAdmin(viewer)
  const { format, name, startsOn, endsOn = null } = input
  return db.transaction(async (tx) => {
    if (!(await lockTeam(tx, viewer))?.timeZone) {
      const message = 'Choose the team’s timezone before adding a season.'
      throw fieldError('body', TIME_ZONE_REQUIRED, message)
    }
    await checkOverlap(tx, viewer.teamId, format, { startsOn, endsOn })
    const [created] = await tx
      .insert(season)
      .values({ teamId: viewer.teamId, format, name, startsOn, endsOn })
      .returning({ id: season.id })
    if (!created) throw new Error('season insert returned no row')
    return readSeason(tx, viewer.teamId, created.id)
  })
}

/** Under the team lock: the season's id, as stored, and format. 404 outside the team, 409 at another version. */
async function seasonToChange(tx: Db, viewer: ResolvedMembership, id: string, version: number) {
  await lockTeam(tx, viewer)
  const [row] = isPathId(id)
    ? await tx
        .select({ id: season.id, format: season.format, version: season.version })
        .from(season)
        .where(and(eq(season.id, id), eq(season.teamId, viewer.teamId)))
    : []
  if (!row) throw notFound('season')
  if (row.version !== version) {
    throw new AppError('stale_edit', 'This season changed since you opened it. Reload and retry.')
  }
  return row
}

/** `PATCH /seasons/:id` (admins): the name and dates. The format never changes. */
export async function editSeason(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
  pathId: string,
  { version, name, startsOn, endsOn }: EditSeasonRequest,
): Promise<Season> {
  assertAdmin(viewer)
  return db.transaction(async (tx) => {
    const { id, format } = await seasonToChange(tx, viewer, pathId, version)
    await checkOverlap(tx, viewer.teamId, format, { startsOn, endsOn }, id)
    await tx
      .update(season)
      .set({ name, startsOn, endsOn, version: version + 1, updatedAt: sql`now()` })
      .where(eq(season.id, id))
    return readSeason(tx, viewer.teamId, id)
  })
}

/** `DELETE /seasons/:id` (admins). Its matches stay; the season before it reopens if it has no last day. */
export async function deleteSeason(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
  id: string,
  version: number,
): Promise<void> {
  assertAdmin(viewer)
  await db.transaction(async (tx) => {
    await seasonToChange(tx, viewer, id, version)
    await tx.delete(season).where(eq(season.id, id))
  })
}

/**
 * `PUT /time-zone` (admins). Postgres accepts made-up zones like `FOO+5`, so only listed names pass.
 * The update itself takes the lock of `lockTeam`, so this waits for other season writes too.
 */
export async function setTimeZone(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
  { timeZone }: TimeZoneSetting,
): Promise<TimeZoneSetting> {
  assertAdmin(viewer)
  const { rows } = await db.execute(sql`SELECT 1 FROM pg_timezone_names WHERE name = ${timeZone}`)
  if (rows.length === 0) {
    throw fieldError('timeZone', TIME_ZONE_UNKNOWN, 'Choose a timezone from the list.')
  }
  await db.update(team).set({ timeZone }).where(eq(team.id, viewer.teamId))
  return { timeZone }
}

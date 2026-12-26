import { randomUUID } from 'node:crypto'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import {
  ARCHETYPE_MERGE_FORMAT_MISMATCH,
  ARCHETYPE_MERGE_SELF,
  ARCHETYPE_MERGE_TARGET_ALIAS,
  ARCHETYPE_NAME_TAKEN,
  type AdminArchetypeCatalogResponse,
  type Archetype,
  type CreateArchetypeRequest,
  type CreateArchetypeResponse,
  type ListArchetypesResponse,
  type MergeArchetypeRequest,
  type MergeArchetypeResponse,
  type RenameArchetypeRequest,
  type RenameArchetypeResponse,
} from '../../shared/contracts/archetypes'
import { isPathId, type Format } from '../../shared/contracts/common'
import { normalizeArchetypeName } from '../../shared/domain/archetype-name'
import { archetype } from '../db/schema/catalog'
import type { Tx } from '../db/types'
import { lockTeam, recheckMembership, type ResolvedMembership } from '../policies/membership'
import { canManageArchetypes } from '../policies/permissions'
import { AppError, fieldError } from '../utils/errors'

const columns = {
  id: archetype.id,
  format: archetype.format,
  displayName: archetype.displayName,
  canonicalId: archetype.canonicalId,
}
const toArchetype = (r: { id: string; format: string; displayName: string; canonicalId: string }) =>
  ({ ...r, format: r.format as Format }) satisfies Archetype
/** The stored display name: the contract already trimmed it; inner spacing collapses to one. */
const cleanName = (name: string) => name.replace(/\s+/g, ' ')
const notFound = () => new AppError('not_found', 'That archetype does not exist.')

function assertAdmin(viewer: ResolvedMembership) {
  if (!canManageArchetypes(viewer)) {
    throw new AppError('forbidden', 'Only admins can rename or merge archetypes.')
  }
}

/**
 * Merges and renames take this before any archetype, so a team's run one at a time: each can wait
 * for rows or names another holds, in no fixed order, and two at once could deadlock.
 */
async function lockCatalogAsAdmin(tx: Tx, viewer: ResolvedMembership) {
  await lockTeam(tx, viewer.teamId, 'no key update')
  assertAdmin(await recheckMembership(tx, viewer))
}

/** `GET /archetypes?format=`: the team's canonical entries for one format (merged aliases left out). */
export async function listArchetypes(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
  format: Format,
): Promise<ListArchetypesResponse> {
  const rows = await db
    .select(columns)
    .from(archetype)
    .where(
      and(
        eq(archetype.teamId, viewer.teamId),
        eq(archetype.format, format),
        eq(archetype.canonicalId, archetype.id),
      ),
    )
    .orderBy(asc(archetype.displayName), asc(archetype.id))
  return { archetypes: rows.map(toArchetype) }
}

/**
 * `POST /archetypes`: any member may add one (PRODUCT_DESIGN §4). An exact normalized-name match
 * in the team and format returns the existing canonical entry with `created: false`. The unique index decides,
 * so two simultaneous creates of one name make one row: the loser's insert does nothing and then
 * reads the winner's committed row.
 */
export async function createArchetype(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
  input: CreateArchetypeRequest,
): Promise<CreateArchetypeResponse> {
  const normalizedName = normalizeArchetypeName(input.displayName)
  const displayName = cleanName(input.displayName)
  const id = randomUUID()
  const [created] = await db.transaction(async (tx) => {
    await lockTeam(tx, viewer.teamId)
    await recheckMembership(tx, viewer)
    return tx
      .insert(archetype)
      .values({
        id,
        teamId: viewer.teamId,
        format: input.format,
        displayName,
        normalizedName,
        canonicalId: id,
      })
      .onConflictDoNothing({
        target: [archetype.teamId, archetype.format, archetype.normalizedName],
      })
      .returning(columns)
  })
  if (created) return { archetype: toArchetype(created), created: true }
  // A match can be a merged alias; answer with what it reports as, the entry the picker lists.
  const [existing] = await db
    .select(columns)
    .from(archetype)
    .where(
      and(
        eq(archetype.teamId, viewer.teamId),
        eq(archetype.format, input.format),
        eq(
          archetype.id,
          db
            .select({ canonicalId: archetype.canonicalId })
            .from(archetype)
            .where(
              and(
                eq(archetype.teamId, viewer.teamId),
                eq(archetype.format, input.format),
                eq(archetype.normalizedName, normalizedName),
              ),
            ),
        ),
      ),
    )
  if (!existing) throw new Error('archetype conflict without an existing row')
  return { archetype: toArchetype(existing), created: false }
}

/**
 * `GET /archetypes?format=&view=admin` (admins only): canonical entries with the decks and matches
 * that resolve to them and the aliases merged into them. A mirror match counts once.
 */
export async function listAdminArchetypes(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
  format: Format,
): Promise<AdminArchetypeCatalogResponse> {
  assertAdmin(viewer)
  const { teamId } = viewer
  const rows = await db
    .select(columns)
    .from(archetype)
    .where(and(eq(archetype.teamId, teamId), eq(archetype.format, format)))
    .orderBy(asc(archetype.displayName), asc(archetype.id))
  const count = async (query: ReturnType<typeof sql>) =>
    new Map((await db.execute<{ grp: string; n: number }>(query)).rows.map((r) => [r.grp, r.n]))
  const decks = await count(sql`
    SELECT a.canonical_id AS grp, count(*)::int AS n
    FROM deck d JOIN archetype a ON a.id = d.archetype_id
    WHERE d.team_id = ${teamId} AND d.format = ${format} AND d.archived_at IS NULL
    GROUP BY 1`)
  const matches = await count(sql`
    SELECT s.grp, count(DISTINCT s.id)::int AS n FROM (
      SELECT m.id, a.canonical_id AS grp
      FROM match m JOIN archetype a ON a.id = m.own_archetype_id
      WHERE m.team_id = ${teamId} AND m.format = ${format}
      UNION ALL
      SELECT m.id, a.canonical_id
      FROM match m JOIN archetype a ON a.id = m.opponent_archetype_id
      WHERE m.team_id = ${teamId} AND m.format = ${format}
    ) s GROUP BY 1`)
  return {
    archetypes: rows
      .filter((r) => r.canonicalId === r.id)
      .map((r) => ({
        id: r.id,
        format: r.format as Format,
        displayName: r.displayName,
        deckCount: decks.get(r.id) ?? 0,
        matchCount: matches.get(r.id) ?? 0,
        aliases: rows
          .filter((x) => x.canonicalId === r.id && x.id !== r.id)
          .map((x) => ({ id: x.id, displayName: x.displayName })),
      })),
  }
}

/**
 * `PATCH /archetypes/:id` (admins only): only the display name and its normalized form change.
 * The unique index decides a duplicate, so a simultaneous rename to the same name also fails.
 */
export async function renameArchetype(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
  id: string,
  input: RenameArchetypeRequest,
): Promise<RenameArchetypeResponse> {
  assertAdmin(viewer)
  if (!isPathId(id)) throw notFound()
  const displayName = cleanName(input.displayName)
  let row
  try {
    ;[row] = await db.transaction(async (tx) => {
      await lockCatalogAsAdmin(tx, viewer)
      return tx
        .update(archetype)
        .set({ displayName, normalizedName: normalizeArchetypeName(displayName) })
        .where(
          and(
            eq(archetype.id, id),
            eq(archetype.teamId, viewer.teamId),
            // A merged alias keeps its original name as history; only canonical entries rename.
            eq(archetype.canonicalId, archetype.id),
          ),
        )
        .returning(columns)
    })
  } catch (err) {
    const e = err as { code?: string; cause?: { code?: string } }
    if ((e.cause?.code ?? e.code) !== '23505') throw err
    const message = 'Another archetype in this format already has that name.'
    throw fieldError('displayName', ARCHETYPE_NAME_TAKEN, message)
  }
  if (!row) throw notFound()
  return { archetype: toArchetype(row) }
}

/**
 * `POST /archetypes/:id/merge` (admins only, BACKEND_ARCHITECTURE §5): in one transaction, every
 * archetype reporting as the source (itself and its earlier aliases) reports as the target. Only
 * `canonical_id` changes, so decks and matches keep their original archetype ids, and mappings
 * stay flat.
 */
export async function mergeArchetype(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
  id: string,
  input: MergeArchetypeRequest,
): Promise<MergeArchetypeResponse> {
  assertAdmin(viewer)
  if (!isPathId(id)) throw notFound()
  const { targetId } = input
  if (id === targetId) {
    throw fieldError('targetId', ARCHETYPE_MERGE_SELF, 'An archetype cannot merge into itself.')
  }
  return db.transaction(async (tx) => {
    await lockCatalogAsAdmin(tx, viewer)
    const rows = await tx
      .select(columns)
      .from(archetype)
      .where(and(eq(archetype.teamId, viewer.teamId), inArray(archetype.id, [id, targetId])))
      .orderBy(asc(archetype.id))
      .for('no key update')
    const source = rows.find((r) => r.id === id)
    const target = rows.find((r) => r.id === targetId)
    // An alias is not listed in the catalog; merging it alone would split its group.
    if (!source || source.canonicalId !== source.id || !target) throw notFound()
    if (target.format !== source.format) {
      const message = 'Only archetypes of the same format can be merged.'
      throw fieldError('targetId', ARCHETYPE_MERGE_FORMAT_MISMATCH, message)
    }
    if (target.canonicalId !== target.id) {
      const message = 'That archetype is already merged into another one. Merge into that one.'
      throw fieldError('targetId', ARCHETYPE_MERGE_TARGET_ALIAS, message)
    }
    const merged = await tx
      .update(archetype)
      .set({ canonicalId: target.id })
      .where(and(eq(archetype.teamId, viewer.teamId), eq(archetype.canonicalId, source.id)))
      .returning(columns)
    return { target: toArchetype(target), merged: merged.map(toArchetype) }
  })
}

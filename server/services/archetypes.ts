import { randomUUID } from 'node:crypto'
import { and, asc, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type {
  Archetype,
  CreateArchetypeRequest,
  CreateArchetypeResponse,
  ListArchetypesResponse,
} from '../../shared/contracts/archetypes'
import type { Format } from '../../shared/contracts/common'
import { normalizeArchetypeName } from '../../shared/domain/archetype-name'
import { archetype } from '../db/schema/catalog'
import type { ResolvedMembership } from '../policies/membership'

const columns = {
  id: archetype.id,
  format: archetype.format,
  displayName: archetype.displayName,
  canonicalId: archetype.canonicalId,
}
const toArchetype = (r: { id: string; format: string; displayName: string; canonicalId: string }) =>
  ({ ...r, format: r.format as Format }) satisfies Archetype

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
  const displayName = input.displayName.replace(/\s+/g, ' ')
  const id = randomUUID()
  const [created] = await db
    .insert(archetype)
    .values({
      id,
      teamId: viewer.teamId,
      format: input.format,
      displayName,
      normalizedName,
      canonicalId: id,
    })
    .onConflictDoNothing({ target: [archetype.teamId, archetype.format, archetype.normalizedName] })
    .returning(columns)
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

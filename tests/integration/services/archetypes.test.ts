import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  createArchetypeResponseSchema,
  listArchetypesResponseSchema,
} from '../../../shared/contracts/archetypes'
import { archetype } from '../../../server/db/schema/catalog'
import { membership, team } from '../../../server/db/schema/team'
import type { ResolvedMembership } from '../../../server/policies/membership'
import { createArchetype, listArchetypes } from '../../../server/services/archetypes'
import { databaseUrl } from '../db/test-database'

const pool = new pg.Pool({ connectionString: databaseUrl, max: 10 })
const db = drizzle(pool)
const run = Math.random().toString(36).slice(2, 8)
const teams = { a: randomUUID(), b: randomUUID() }
const a = {
  burn: randomUUID(),
  monoRed: randomUUID(),
  murktide: randomUUID(),
  rakdos: randomUUID(),
  other: randomUUID(),
}
const members = { [teams.a]: randomUUID(), [teams.b]: randomUUID() }
const viewer = (teamId = teams.a): ResolvedMembership => ({
  membershipId: members[teamId]!,
  teamId,
  role: 'member',
  displayName: 'Viewer',
})

beforeAll(async () => {
  await db.insert(team).values([
    { id: teams.a, name: `Arch A ${run}` },
    { id: teams.b, name: `Arch B ${run}` },
  ])
  await db
    .insert(membership)
    .values(Object.entries(members).map(([teamId, id]) => ({ id, teamId, displayName: 'Viewer' })))
  const arch = (id: string, teamId: string, format: string, name: string, canonicalId = id) => ({
    id,
    teamId,
    format,
    displayName: name,
    normalizedName: name.toLowerCase(),
    canonicalId,
  })
  await db
    .insert(archetype)
    .values([
      arch(a.burn, teams.a, 'modern', 'Burn'),
      arch(a.murktide, teams.a, 'modern', 'Murktide'),
      arch(a.rakdos, teams.a, 'pioneer', 'Rakdos'),
      arch(a.other, teams.b, 'modern', 'Amulet'),
    ])
  await db.insert(archetype).values(arch(a.monoRed, teams.a, 'modern', 'Mono Red', a.burn))
})

afterAll(async () => {
  for (const t of Object.values(teams)) {
    await db.execute(sql`DELETE FROM archetype WHERE team_id = ${t} AND id <> canonical_id`)
    await db.execute(sql`DELETE FROM archetype WHERE team_id = ${t}`)
    await db.execute(sql`DELETE FROM membership WHERE team_id = ${t}`)
    await db.execute(sql`DELETE FROM team WHERE id = ${t}`)
  }
  await pool.end()
})

describe('listArchetypes', () => {
  it('returns one format’s canonical entries for the viewer’s team, sorted', async () => {
    const body = listArchetypesResponseSchema.parse(await listArchetypes(db, viewer(), 'modern'))
    // No merged alias (Mono Red), no pioneer, no other team.
    expect(body.archetypes.map((x) => x.id)).toEqual([a.burn, a.murktide])
    expect((await listArchetypes(db, viewer(teams.b), 'pioneer')).archetypes).toEqual([])
  })
})

describe('createArchetype', () => {
  it('creates a canonical archetype (created: true)', async () => {
    const res = createArchetypeResponseSchema.parse(
      await createArchetype(db, viewer(), { format: 'standard', displayName: 'Domain   Ramp' }),
    )
    expect(res).toMatchObject({
      created: true,
      archetype: { format: 'standard', displayName: 'Domain Ramp' },
    })
    expect(res.archetype.canonicalId).toBe(res.archetype.id)
    const { rows } = await db.execute(
      sql`SELECT normalized_name FROM archetype WHERE id = ${res.archetype.id}`,
    )
    expect(rows[0]).toEqual({ normalized_name: 'domain ramp' })
  })

  it('returns the existing archetype for an exact normalized-name match (created: false)', async () => {
    expect(
      await createArchetype(db, viewer(), { format: 'modern', displayName: '  BURN ' }),
    ).toEqual({
      created: false,
      archetype: { id: a.burn, format: 'modern', displayName: 'Burn', canonicalId: a.burn },
    })
    // A merged alias's name answers with its canonical target, the entry the picker lists.
    expect(
      await createArchetype(db, viewer(), { format: 'modern', displayName: 'mono  red' }),
    ).toEqual({
      created: false,
      archetype: { id: a.burn, format: 'modern', displayName: 'Burn', canonicalId: a.burn },
    })
  })

  it('treats the same name in another format or team as a new archetype', async () => {
    expect(
      (await createArchetype(db, viewer(), { format: 'pioneer', displayName: 'Burn' })).created,
    ).toBe(true)
    expect(
      (await createArchetype(db, viewer(teams.b), { format: 'modern', displayName: 'Burn' }))
        .created,
    ).toBe(true)
  })

  it('eight simultaneous creates of one name make one row, one created: true', async () => {
    const names = ['Goryo', 'goryo', ' GORYO', 'Goryo ', 'goRYO', 'Goryo', 'goryo  ', 'GORYO']
    const results = await Promise.all(
      names.map((displayName) => createArchetype(db, viewer(), { format: 'modern', displayName })),
    )
    expect(new Set(results.map((r) => r.archetype.id)).size).toBe(1)
    expect(results.filter((r) => r.created)).toHaveLength(1)
    const { rows } = await db.execute(
      sql`SELECT count(*)::int AS n FROM archetype WHERE team_id = ${teams.a} AND normalized_name = 'goryo'`,
    )
    expect(rows[0]).toEqual({ n: 1 })
  })
})

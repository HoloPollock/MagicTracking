import { randomUUID } from 'node:crypto'
import { asc, eq, inArray, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  ARCHETYPE_MERGE_FORMAT_MISMATCH,
  ARCHETYPE_MERGE_SELF,
  ARCHETYPE_MERGE_TARGET_ALIAS,
  ARCHETYPE_NAME_TAKEN,
  adminArchetypeCatalogResponseSchema,
  mergeArchetypeResponseSchema,
  renameArchetypeResponseSchema,
} from '../../../shared/contracts/archetypes'
import { user } from '../../../server/db/schema/auth'
import { archetype, deck } from '../../../server/db/schema/catalog'
import { match } from '../../../server/db/schema/matches'
import { membership, team } from '../../../server/db/schema/team'
import type { ResolvedMembership } from '../../../server/policies/membership'
import {
  listAdminArchetypes,
  listArchetypes,
  mergeArchetype,
  renameArchetype,
} from '../../../server/services/archetypes'
import { readMatchups } from '../../../server/services/reports'
import { AppError } from '../../../server/utils/errors'
import { queued } from '../db/lock-waits'
import { databaseUrl } from '../db/test-database'

// BACKEND_ARCHITECTURE §5: "Keep the original archetype IDs on matches and decks. Each archetype
// resolves directly to a canonical reporting archetype in the same team and format. On merge, move
// the source group's canonical mappings to the target in one transaction, retaining original rows
// and IDs. Keep mappings flat, prevent cycles, and reject cross-format/team merges." and "Use
// case/whitespace normalization for exact duplicate prevention while retaining the requested
// display name."

const pool = new pg.Pool({ connectionString: databaseUrl, max: 6 })
const db = drizzle(pool)
const run = Math.random().toString(36).slice(2, 8)
const teams = { a: randomUUID(), b: randomUUID() }
const owner = randomUUID()
const keys = ['burn', 'boros', 'rdw', 'zoo', 'tron', 'eldrazi', 'murk', 'rak', 'x', 'y', 'z']
const a = Object.fromEntries(keys.map((k) => [k, randomUUID()])) as Record<string, string>
const other = randomUUID()
const decks = { burn: randomUUID(), boros: randomUUID(), old: randomUUID() }

const viewer = (role: ResolvedMembership['role'], teamId = teams.a): ResolvedMembership => ({
  membershipId: owner,
  teamId,
  role,
  displayName: 'Viewer',
})
const admin = viewer('admin')
const code = (p: Promise<unknown>) =>
  p.then(
    () => 'resolved',
    (e: unknown) =>
      e instanceof AppError
        ? [
            e.code,
            ...Object.values(e.fieldErrors ?? {})
              .flat()
              .map((f) => f.code),
          ].join(':')
        : String(e),
  )
const canonicalOf = async (id: string) =>
  (await db.select({ c: archetype.canonicalId }).from(archetype).where(eq(archetype.id, id)))[0]?.c
const references = () =>
  Promise.all([
    db
      .select({ id: deck.id, a: deck.archetypeId })
      .from(deck)
      .where(eq(deck.teamId, teams.a))
      .orderBy(asc(deck.id)),
    db
      .select({ id: match.id, own: match.ownArchetypeId, opp: match.opponentArchetypeId })
      .from(match)
      .where(eq(match.teamId, teams.a))
      .orderBy(asc(match.id)),
  ])

beforeAll(async () => {
  await db.insert(team).values([
    { id: teams.a, name: `Admin A ${run}` },
    { id: teams.b, name: `Admin B ${run}` },
  ])
  await db
    .insert(user)
    .values({ id: `arch-${run}`, name: 'Player', email: `arch-${run}@users.invalid` })
  await db.insert(membership).values({
    id: owner,
    teamId: teams.a,
    userId: `arch-${run}`,
    displayName: 'O',
    role: 'admin',
  })
  const arch = (k: string, name: string, format = 'modern', teamId = teams.a, id = a[k]!) => ({
    id,
    teamId,
    format,
    displayName: name,
    normalizedName: name.toLowerCase(),
    canonicalId: id,
  })
  await db
    .insert(archetype)
    .values([
      arch('burn', 'Burn'),
      arch('boros', 'Boros Burn'),
      arch('rdw', 'RDW'),
      arch('zoo', 'Zoo'),
      arch('tron', 'Tron'),
      arch('eldrazi', 'Eldrazi Tron'),
      arch('murk', 'Murktide'),
      arch('rak', 'Rakdos', 'pioneer'),
      arch('x', 'X'),
      arch('y', 'Y'),
      arch('z', 'Z'),
      arch('', 'Amulet', 'modern', teams.b, other),
    ])
  await db.insert(deck).values([
    {
      id: decks.burn,
      teamId: teams.a,
      ownerMembershipId: owner,
      name: 'My Burn',
      format: 'modern',
      archetypeId: a.burn!,
    },
    {
      id: decks.boros,
      teamId: teams.a,
      ownerMembershipId: owner,
      name: 'My Boros',
      format: 'modern',
      archetypeId: a.boros!,
    },
    // Archived decks are not counted.
    {
      id: decks.old,
      teamId: teams.a,
      ownerMembershipId: owner,
      name: 'Old',
      format: 'modern',
      archetypeId: a.boros!,
      archivedAt: new Date(),
    },
  ])
  const m = (deckId: string, own: string, opp: string | null, outcome: string) => ({
    teamId: teams.a,
    reporterMembershipId: owner,
    deckId,
    format: 'modern',
    ownArchetypeId: own,
    opponentStatus: opp ? 'known' : 'unknown',
    opponentArchetypeId: opp,
    entryMode: 'match_only',
    outcome,
  })
  await db.insert(match).values([
    m(decks.burn, a.burn!, a.murk!, 'W'),
    m(decks.boros, a.boros!, a.murk!, 'L'),
    // A Burn vs Boros Burn mirror: after the merge it is one match of the group, counted once.
    m(decks.burn, a.burn!, a.boros!, 'W'),
    m(decks.boros, a.boros!, null, 'D'),
  ])
})

afterAll(async () => {
  for (const t of Object.values(teams)) {
    await db.execute(sql`DELETE FROM match WHERE team_id = ${t}`)
    await db.execute(sql`DELETE FROM deck WHERE team_id = ${t}`)
    await db.execute(sql`UPDATE archetype SET canonical_id = id WHERE team_id = ${t}`)
    await db.execute(sql`DELETE FROM archetype WHERE team_id = ${t}`)
    await db.execute(sql`DELETE FROM membership WHERE team_id = ${t}`)
    await db.execute(sql`DELETE FROM team WHERE id = ${t}`)
  }
  await db.execute(sql`DELETE FROM "user" WHERE id = ${`arch-${run}`}`)
  await pool.end()
})

describe('admin only', () => {
  it.each(['member', 'team_sharer'] as const)(
    '%s → 403 on rename, merge, and catalog',
    async (role) => {
      const v = viewer(role)
      expect(await code(renameArchetype(db, v, a.zoo!, { displayName: 'Zoo 2' }))).toBe('forbidden')
      expect(await code(mergeArchetype(db, v, a.zoo!, { targetId: a.tron! }))).toBe('forbidden')
      expect(await code(listAdminArchetypes(db, v, 'modern'))).toBe('forbidden')
      expect(await canonicalOf(a.zoo!)).toBe(a.zoo)
    },
  )

  it('another team’s archetype is 404, as source or target', async () => {
    expect(await code(renameArchetype(db, admin, other, { displayName: 'Mine' }))).toBe('not_found')
    expect(await code(renameArchetype(db, admin, 'nope', { displayName: 'Mine' }))).toBe(
      'not_found',
    )
    expect(await code(mergeArchetype(db, admin, other, { targetId: a.zoo! }))).toBe('not_found')
    expect(await code(mergeArchetype(db, admin, a.zoo!, { targetId: other }))).toBe('not_found')
    expect(await canonicalOf(a.zoo!)).toBe(a.zoo)
  })
})

describe('renameArchetype', () => {
  it('changes only the display name and its normalized form', async () => {
    const res = await renameArchetype(db, admin, a.rdw!, { displayName: 'Red  Deck Wins' })
    expect(renameArchetypeResponseSchema.parse(res).archetype).toEqual({
      id: a.rdw,
      format: 'modern',
      displayName: 'Red Deck Wins',
      canonicalId: a.rdw,
    })
    const [row] = await db.select().from(archetype).where(eq(archetype.id, a.rdw!))
    expect(row?.normalizedName).toBe('red deck wins')
    // A case-only change of its own name is not a duplicate.
    await renameArchetype(db, admin, a.rdw!, { displayName: 'RED DECK WINS' })
  })

  it('refuses a name another archetype of the format has, in any case or spacing', async () => {
    expect(await code(renameArchetype(db, admin, a.rdw!, { displayName: '  burn ' }))).toBe(
      `validation_failed:${ARCHETYPE_NAME_TAKEN}`,
    )
    // The same name in another format is fine.
    await renameArchetype(db, admin, a.rak!, { displayName: 'Burn' })
  })

  it('two simultaneous renames to one new name: exactly one wins (the unique index)', async () => {
    const results = await Promise.all(
      [a.x!, a.y!, a.z!].map((id) => code(renameArchetype(db, admin, id, { displayName: 'Same' }))),
    )
    expect(results.sort()).toEqual([
      'resolved',
      `validation_failed:${ARCHETYPE_NAME_TAKEN}`,
      `validation_failed:${ARCHETYPE_NAME_TAKEN}`,
    ])
  })

  it('two renames swapping two names at once: both are refused, in either order', async () => {
    const [X, Y] = [randomUUID(), randomUUID()]
    const row = { teamId: teams.a, format: 'modern' }
    await db.insert(archetype).values([
      { ...row, id: X, canonicalId: X, displayName: 'Swap X', normalizedName: 'swap x' },
      { ...row, id: Y, canonicalId: Y, displayName: 'Swap Y', normalizedName: 'swap y' },
    ])
    const rename = (id: string, displayName: string) => () =>
      code(renameArchetype(db, admin, id, { displayName }))
    const [toY, toX] = [rename(X, 'Swap Y'), rename(Y, 'Swap X')]
    const taken = `validation_failed:${ARCHETYPE_NAME_TAKEN}`
    // Both wait only if the second queues behind the first; running side by side, they can deadlock.
    expect(await queued(db, archetype, X, toY, toX)).toEqual([taken, taken])
    expect(await queued(db, archetype, Y, toX, toY)).toEqual([taken, taken])
    await db.delete(archetype).where(inArray(archetype.id, [X, Y]))
  })
})

describe('mergeArchetype', () => {
  it('refuses self, cross-format, and into-an-alias merges with the contract codes', async () => {
    expect(await code(mergeArchetype(db, admin, a.zoo!, { targetId: a.zoo! }))).toBe(
      `validation_failed:${ARCHETYPE_MERGE_SELF}`,
    )
    expect(await code(mergeArchetype(db, admin, a.zoo!, { targetId: a.rak! }))).toBe(
      `validation_failed:${ARCHETYPE_MERGE_FORMAT_MISMATCH}`,
    )
    await mergeArchetype(db, admin, a.eldrazi!, { targetId: a.tron! })
    expect(await code(mergeArchetype(db, admin, a.zoo!, { targetId: a.eldrazi! }))).toBe(
      `validation_failed:${ARCHETYPE_MERGE_TARGET_ALIAS}`,
    )
    expect(await canonicalOf(a.zoo!)).toBe(a.zoo)
  })

  it('A into B and B into C at once: no alias points at another alias, in either order', async () => {
    const merge = (from: string, targetId: string) => () =>
      code(mergeArchetype(db, admin, from, { targetId }))
    const [A, B, C] = [a.x!, a.y!, a.z!]
    expect(await queued(db, archetype, B, merge(B, C), merge(A, B))).toEqual([
      'resolved',
      `validation_failed:${ARCHETYPE_MERGE_TARGET_ALIAS}`,
    ])
    expect(await Promise.all([A, B, C].map(canonicalOf))).toEqual([A, C, C])
    await db.update(archetype).set({ canonicalId: B }).where(eq(archetype.id, B))
    expect(await queued(db, archetype, B, merge(A, B), merge(B, C))).toEqual([
      'resolved',
      'resolved',
    ])
    expect(await Promise.all([A, B, C].map(canonicalOf))).toEqual([C, C, C])
  })

  describe('A into B at the same time as a merge naming A’s alias', () => {
    // Rows are locked in id order: the alias comes before B, so the other merge holds it first.
    const alias = '00000000-0000-4000-8000-000000000000'
    const B = 'ffffffff-ffff-4fff-bfff-ffffffffffff'
    const A = randomUUID()
    const merge = (from: string, targetId: string) => () =>
      code(mergeArchetype(db, admin, from, { targetId }))
    const group = inArray(archetype.id, [alias, A, B])

    beforeEach(async () => {
      await db.insert(archetype).values(
        [alias, A, B].map((id) => ({
          id,
          teamId: teams.a,
          format: 'modern',
          displayName: id,
          normalizedName: id,
          canonicalId: id === alias ? A : id,
        })),
      )
    })
    afterEach(() => db.delete(archetype).where(group))

    it.each([
      ['as its target', merge(B, alias), `validation_failed:${ARCHETYPE_MERGE_TARGET_ALIAS}`],
      ['as its source', merge(alias, B), 'not_found'],
    ])('%s: one is saved and one refused, in either order', async (_, other, refused) => {
      const canonicals = () => Promise.all([alias, A, B].map(canonicalOf))
      expect(await queued(db, archetype, B, merge(A, B), other)).toEqual(['resolved', refused])
      expect(await canonicals()).toEqual([B, B, B])
      await db
        .update(archetype)
        .set({ canonicalId: A })
        .where(inArray(archetype.id, [alias, A]))
      expect(await queued(db, archetype, B, other, merge(A, B))).toEqual([refused, 'resolved'])
      expect(await canonicals()).toEqual([B, B, B])
    })
  })

  it('A into B, then B into C: A and B both map straight to C; no deck or match row changes', async () => {
    const before = await references()
    const first = mergeArchetypeResponseSchema.parse(
      await mergeArchetype(db, admin, a.boros!, { targetId: a.burn! }),
    )
    expect(first.merged.map((r) => r.id)).toEqual([a.boros])
    const second = mergeArchetypeResponseSchema.parse(
      await mergeArchetype(db, admin, a.burn!, { targetId: a.rdw! }),
    )
    expect(second.target.id).toBe(a.rdw)
    expect(second.merged.map((r) => r.id).sort()).toEqual([a.boros, a.burn].sort())
    expect(await canonicalOf(a.boros!)).toBe(a.rdw)
    expect(await canonicalOf(a.burn!)).toBe(a.rdw)
    expect(await references()).toEqual(before)
    // A merged alias cannot be the source on its own: it is not in the catalog.
    expect(await code(mergeArchetype(db, admin, a.boros!, { targetId: a.zoo! }))).toBe('not_found')
    expect(await code(renameArchetype(db, admin, a.boros!, { displayName: 'Boros 2' }))).toBe(
      'not_found',
    )
  })

  it('reports combine the group and logging suggestions drop the source', async () => {
    const own = await readMatchups(db, admin, { view: 'team', format: 'modern' }, 'ownArchetype')
    const groups = own.rows.filter((r) => r.group.kind === 'archetype')
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ group: { id: a.rdw }, wins: 2, losses: 1, draws: 1 })
    const listed = (await listArchetypes(db, admin, 'modern')).archetypes.map((r) => r.id)
    expect(listed).toContain(a.rdw)
    expect(listed).not.toContain(a.burn)
    expect(listed).not.toContain(a.boros)
  })
})

describe('listAdminArchetypes', () => {
  it('counts current decks and each match once per group, with aliases, for one team and format', async () => {
    const res = adminArchetypeCatalogResponseSchema.parse(
      await listAdminArchetypes(db, admin, 'modern'),
    )
    const byId = new Map(res.archetypes.map((r) => [r.id, r]))
    expect(byId.has(a.burn!)).toBe(false)
    expect(byId.has(other)).toBe(false)
    expect(byId.has(a.rak!)).toBe(false)
    const rdw = byId.get(a.rdw!)
    expect(rdw?.deckCount).toBe(2)
    // Four matches resolve to the group; the Burn vs Boros mirror counts once.
    expect(rdw?.matchCount).toBe(4)
    expect(rdw?.aliases.map((x) => x.id).sort()).toEqual([a.boros, a.burn].sort())
    expect(byId.get(a.murk!)).toMatchObject({ deckCount: 0, matchCount: 2, aliases: [] })
    expect(byId.get(a.tron!)?.aliases).toEqual([{ id: a.eldrazi, displayName: 'Eldrazi Tron' }])
  })
})

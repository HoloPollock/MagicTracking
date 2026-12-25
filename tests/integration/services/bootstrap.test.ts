import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bootstrapResponseSchema } from '../../../shared/contracts/bootstrap'
import { user } from '../../../server/db/schema/auth'
import { archetype, deck, memberPreference } from '../../../server/db/schema/catalog'
import { match } from '../../../server/db/schema/matches'
import { membership, team } from '../../../server/db/schema/team'
import type { ResolvedMembership } from '../../../server/policies/membership'
import { readBootstrap } from '../../../server/services/bootstrap'
import { databaseUrl } from '../db/test-database'

const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 })
const db = drizzle(pool)
const run = Math.random().toString(36).slice(2, 8)
const u = (k: string) => `boot-${k}-${run}`
const id = () => randomUUID()

const teamA = id()
const teamB = id()
const m = { viewer: id(), mate: id(), other: id() }
const a = { burn: id(), monoRed: id(), murktide: id(), rakdos: id(), otherBurn: id() }
const d = { burn: id(), rakdos: id(), archived: id(), mate: id(), other: id() }

let viewer: ResolvedMembership

beforeAll(async () => {
  for (const k of ['viewer', 'mate', 'other']) {
    await db
      .insert(user)
      .values({ id: u(k), name: 'Player', email: `google-${u(k)}@users.invalid` })
  }
  await db.insert(team).values([
    { id: teamA, name: `Boot A ${run}` },
    { id: teamB, name: `Boot B ${run}` },
  ])
  await db.insert(membership).values([
    {
      id: m.viewer,
      teamId: teamA,
      userId: u('viewer'),
      displayName: 'Test Viewer',
      role: 'team_sharer',
    },
    { id: m.mate, teamId: teamA, userId: u('mate'), displayName: 'Test Mate' },
    { id: m.other, teamId: teamB, userId: u('other'), displayName: 'Test Other' },
  ])
  const arch = (aid: string, teamId: string, format: string, name: string, canonicalId = aid) => ({
    id: aid,
    teamId,
    format,
    displayName: name,
    normalizedName: name.toLowerCase(),
    canonicalId,
  })
  await db
    .insert(archetype)
    .values([
      arch(a.burn, teamA, 'modern', 'Burn'),
      arch(a.murktide, teamA, 'modern', 'Murktide'),
      arch(a.rakdos, teamA, 'pioneer', 'Rakdos'),
      arch(a.otherBurn, teamB, 'modern', 'Other Burn'),
    ])
  // A merged alias: kept as a row, but not a catalog entry.
  await db.insert(archetype).values(arch(a.monoRed, teamA, 'modern', 'Mono Red', a.burn))
  const dk = (
    did: string,
    teamId: string,
    owner: string,
    name: string,
    format: string,
    archetypeId: string,
  ) => ({
    id: did,
    teamId,
    ownerMembershipId: owner,
    name,
    format,
    archetypeId,
  })
  await db.insert(deck).values([
    dk(d.burn, teamA, m.viewer, 'Boros Burn', 'modern', a.burn),
    dk(d.rakdos, teamA, m.viewer, 'Pioneer Rakdos', 'pioneer', a.rakdos),
    {
      ...dk(d.archived, teamA, m.viewer, 'Old Murktide', 'modern', a.murktide),
      archivedAt: new Date(),
    },
    dk(d.mate, teamA, m.mate, 'Mate Burn', 'modern', a.burn),
    dk(d.other, teamB, m.other, 'Other Burn', 'modern', a.otherBurn),
  ])
  await db.insert(match).values({
    teamId: teamA,
    reporterMembershipId: m.viewer,
    deckId: d.burn,
    format: 'modern',
    ownArchetypeId: a.burn,
    opponentStatus: 'unknown',
    entryMode: 'match_only',
    outcome: 'W',
  })
  viewer = {
    membershipId: m.viewer,
    teamId: teamA,
    role: 'team_sharer',
    displayName: 'Test Viewer',
  }
})

const remember = async (lastDeckId: string | null) => {
  await db
    .insert(memberPreference)
    .values({ membershipId: m.viewer, teamId: teamA, lastDeckId })
    .onConflictDoUpdate({ target: memberPreference.membershipId, set: { lastDeckId } })
}

beforeEach(() => remember(d.burn))

afterAll(async () => {
  await db.execute(sql`DELETE FROM member_preference WHERE membership_id = ${m.viewer}`)
  for (const t of [teamA, teamB]) {
    await db.execute(sql`DELETE FROM match WHERE team_id = ${t}`)
    await db.execute(sql`DELETE FROM deck WHERE team_id = ${t}`)
    await db.execute(sql`DELETE FROM archetype WHERE team_id = ${t} AND id <> canonical_id`)
    await db.execute(sql`DELETE FROM archetype WHERE team_id = ${t}`)
    await db.execute(sql`DELETE FROM membership WHERE team_id = ${t}`)
    await db.execute(sql`DELETE FROM team WHERE id = ${t}`)
  }
  await db.execute(sql`DELETE FROM "user" WHERE id LIKE ${`boot-%-${run}`}`)
  await pool.end()
})

describe('readBootstrap', () => {
  it('returns the viewer, own active decks only, and the remembered deck’s format catalog', async () => {
    const body = bootstrapResponseSchema.parse(await readBootstrap(db, viewer))
    expect(body.viewer).toEqual({
      membershipId: m.viewer,
      displayName: 'Test Viewer',
      role: 'team_sharer',
    })
    expect(body.team).toEqual({ name: `Boot A ${run}` })
    expect(body.formats.map((f) => f.key)).toEqual(['modern', 'standard', 'pioneer'])
    // A teammate's deck, another team's deck, and the archived deck are all left out.
    expect(body.decks.map((x) => x.id)).toEqual([d.burn, d.rakdos])
    expect(body.decks[0]).toMatchObject({
      archetype: { id: a.burn, displayName: 'Burn' },
      owner: { membershipId: m.viewer, displayName: 'Test Viewer' },
      archivedAt: null,
      hasMatches: true,
      version: 1,
    })
    expect(body.decks[1]?.hasMatches).toBe(false)
    expect(body.rememberedDeckId).toBe(d.burn)
    // Modern, team A, canonical only: no pioneer, no merged alias, no other team.
    expect(body.archetypes.map((x) => x.id)).toEqual([a.burn, a.murktide])
    expect(JSON.stringify(body)).not.toMatch(/@|users\.invalid|Other/)
    expect(body.flags).toEqual({
      example: false,
      matchDetails: false,
      seasons: false,
    }) // every declared flag, all off (#282)
  })

  it('limits the catalog to the remembered deck’s format', async () => {
    await remember(d.rakdos)
    const body = await readBootstrap(db, viewer)
    expect(body.rememberedDeckId).toBe(d.rakdos)
    expect(body.archetypes).toEqual([
      { id: a.rakdos, format: 'pioneer', displayName: 'Rakdos', canonicalId: a.rakdos },
    ])
  })

  it.each([
    ['archived', () => d.archived],
    ['a teammate’s', () => d.mate],
    // Another team's deck can't be stored at all since migration 0008 (team-groundwork.test.ts).
    ['no', () => null],
  ])('a remembered deck that is %s → null and an empty catalog', async (_, deckId) => {
    await remember(deckId())
    const body = await readBootstrap(db, viewer)
    expect(body.rememberedDeckId).toBeNull()
    expect(body.archetypes).toEqual([])
  })

  it('works with no preference row at all', async () => {
    await db.delete(memberPreference).where(eq(memberPreference.membershipId, m.viewer))
    const body = await readBootstrap(db, viewer)
    expect(body.rememberedDeckId).toBeNull()
  })

  it.each([
    ['member', false, false],
    ['team_sharer', true, false],
    ['admin', true, true],
  ] as const)(
    'derives the capabilities of a %s from the role',
    async (role, canInvite, manages) => {
      expect((await readBootstrap(db, { ...viewer, role })).capabilities).toEqual({
        canInvite,
        canManageMembers: manages,
        canManageArchetypes: manages,
        canManageSeasons: manages,
      })
    },
  )
})

import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { user } from '../../../server/db/schema/auth'
import { archetype, deck, memberPreference } from '../../../server/db/schema/catalog'
import { game, idempotencyRecord, match } from '../../../server/db/schema/matches'
import { invite, membership, team } from '../../../server/db/schema/team'
import { databaseUrl } from './test-database'

// Runs against the throwaway database after global-setup applied db/migrations.
const pool = new pg.Pool({ connectionString: databaseUrl, max: 3 })
const db = drizzle(pool)

/** SQLSTATE of a pg error, directly or wrapped by drizzle in `cause`. */
async function sqlState(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (err) {
    const e = err as { code?: unknown; cause?: { code?: unknown } }
    return e.cause?.code ?? e.code
  }
  return 'no error'
}

/** `ON DELETE RESTRICT`: Postgres 18 reports 23001 (restrict_violation), earlier versions 23503 (#133). */
const RESTRICT_VIOLATION = ['23001', '23503']

// Synthetic identities, unique per run.
const run = Math.random().toString(36).slice(2, 8)
const ids = { team: '', otherTeam: '', member: '', otherMember: '' }
const modern = { burn: randomUUID(), rakdos: randomUUID() }
const pioneerBurn = randomUUID()

async function newArchetype(id: string, format: string, name: string, teamId = ids.team) {
  await db.insert(archetype).values({
    id,
    teamId,
    format,
    displayName: name,
    normalizedName: name.trim().toLowerCase(),
    canonicalId: id,
  })
}

async function newDeck(overrides: Partial<typeof deck.$inferInsert> = {}) {
  const [row] = await db
    .insert(deck)
    .values({
      teamId: ids.team,
      ownerMembershipId: ids.member,
      name: 'Boros Burn',
      format: 'modern',
      archetypeId: modern.burn,
      ...overrides,
    })
    .returning({ id: deck.id })
  return row?.id ?? ''
}

function newMatch(deckId: string, overrides: Partial<typeof match.$inferInsert> = {}) {
  return db
    .insert(match)
    .values({
      teamId: ids.team,
      reporterMembershipId: ids.member,
      deckId,
      format: 'modern',
      ownArchetypeId: modern.burn,
      opponentStatus: 'known',
      opponentArchetypeId: modern.rakdos,
      entryMode: 'games',
      outcome: 'W',
      ...overrides,
    })
    .returning({ id: match.id })
}

beforeAll(async () => {
  for (const [key, u] of [
    ['member', `u-${run}`],
    ['otherMember', `u2-${run}`],
  ] as const) {
    await db.insert(user).values({ id: u, name: 'Test', email: `${u}@example.test` })
    const teamKey = key === 'member' ? 'team' : 'otherTeam'
    const [t] = await db
      .insert(team)
      .values({ name: `T ${u}` })
      .returning({ id: team.id })
    ids[teamKey] = t?.id ?? ''
    const [m] = await db
      .insert(membership)
      .values({ teamId: ids[teamKey], userId: u, displayName: 'Test' })
      .returning({ id: membership.id })
    ids[key] = m?.id ?? ''
  }
  await newArchetype(modern.burn, 'modern', 'Burn')
  await newArchetype(modern.rakdos, 'modern', 'Rakdos Midrange')
  await newArchetype(pioneerBurn, 'pioneer', 'Burn')
})

afterAll(async () => {
  // Children first; every reference except game is RESTRICT.
  const teams = [ids.team, ids.otherTeam]
  for (const t of teams) {
    await db.execute(
      sql`DELETE FROM idempotency_record WHERE actor_membership_id IN (SELECT id FROM membership WHERE team_id = ${t})`,
    )
    await db.execute(
      sql`DELETE FROM member_preference WHERE membership_id IN (SELECT id FROM membership WHERE team_id = ${t})`,
    )
    await db.execute(sql`DELETE FROM invite WHERE team_id = ${t}`)
    await db.execute(sql`DELETE FROM match WHERE team_id = ${t}`)
    await db.execute(sql`DELETE FROM deck WHERE team_id = ${t}`)
    await db.execute(sql`DELETE FROM archetype WHERE team_id = ${t}`)
    await db.execute(sql`DELETE FROM membership WHERE team_id = ${t}`)
    await db.execute(sql`DELETE FROM team WHERE id = ${t}`)
  }
  await db.execute(sql`DELETE FROM "user" WHERE id IN (${`u-${run}`}, ${`u2-${run}`})`)
  await pool.end()
})

describe('archetypes', () => {
  it('rejects a duplicate normalized name in the same team and format (23505)', async () => {
    expect(await sqlState(newArchetype(randomUUID(), 'modern', ' BURN '))).toBe('23505')
  })

  it('allows the same name in another format (already created in pioneer)', async () => {
    const rows = await db.select().from(archetype).where(eq(archetype.id, pioneerBurn))
    expect(rows).toHaveLength(1)
  })

  it('rejects a canonical archetype from another team (23503)', async () => {
    const id = randomUUID()
    expect(
      await sqlState(
        db.insert(archetype).values({
          id,
          teamId: ids.otherTeam,
          format: 'modern',
          displayName: 'Burn',
          normalizedName: 'burn',
          canonicalId: modern.burn,
        }),
      ),
    ).toBe('23503')
  })

  it('rejects a canonical archetype from another format (23503)', async () => {
    const id = randomUUID()
    expect(
      await sqlState(
        db.insert(archetype).values({
          id,
          teamId: ids.team,
          format: 'modern',
          displayName: 'Mono Red',
          normalizedName: 'mono red',
          canonicalId: pioneerBurn,
        }),
      ),
    ).toBe('23503')
  })
})

describe('decks', () => {
  it('rejects an archetype from another format (23503)', async () => {
    expect(await sqlState(newDeck({ archetypeId: pioneerBurn }))).toBe('23503')
  })

  it('rejects an owner from another team (23503)', async () => {
    expect(await sqlState(newDeck({ ownerMembershipId: ids.otherMember }))).toBe('23503')
  })

  it('rejects deleting a deck that has a match (23001 on Postgres 18, 23503 before)', async () => {
    const deckId = await newDeck()
    await newMatch(deckId)
    expect(RESTRICT_VIOLATION).toContain(await sqlState(db.delete(deck).where(eq(deck.id, deckId))))
  })

  it('clears a preference when its unused deck is deleted', async () => {
    const deckId = await newDeck({ name: 'Unused' })
    await db
      .insert(memberPreference)
      .values({ membershipId: ids.member, teamId: ids.team, lastDeckId: deckId })
      .onConflictDoUpdate({ target: memberPreference.membershipId, set: { lastDeckId: deckId } })
    await db.delete(deck).where(eq(deck.id, deckId))
    const [pref] = await db
      .select()
      .from(memberPreference)
      .where(eq(memberPreference.membershipId, ids.member))
    expect(pref?.lastDeckId).toBeNull()
  })
})

describe('matches and games', () => {
  it('rejects a known opponent without an archetype, and unknown with one (23514)', async () => {
    const deckId = await newDeck()
    expect(await sqlState(newMatch(deckId, { opponentArchetypeId: null }))).toBe('23514')
    expect(await sqlState(newMatch(deckId, { opponentStatus: 'unknown' }))).toBe('23514')
    const [ok] = await newMatch(deckId, { opponentStatus: 'unknown', opponentArchetypeId: null })
    expect(ok?.id).toBeTruthy()
  })

  it('rejects an opponent archetype from another format (23503)', async () => {
    const deckId = await newDeck()
    expect(await sqlState(newMatch(deckId, { opponentArchetypeId: pioneerBurn }))).toBe('23503')
  })

  it('rejects a recorded format that differs from the deck (23503)', async () => {
    const deckId = await newDeck()
    expect(
      await sqlState(newMatch(deckId, { format: 'pioneer', ownArchetypeId: pioneerBurn })),
    ).toBe('23503')
  })

  it('keeps the reporter, deck, and own archetype in the match team and format (23503)', async () => {
    const deckId = await newDeck()
    expect(await sqlState(newMatch(deckId, { reporterMembershipId: ids.otherMember }))).toBe(
      '23503',
    )
    expect(await sqlState(newMatch(deckId, { ownArchetypeId: pioneerBurn }))).toBe('23503')
    expect(await sqlState(newMatch(deckId, { teamId: ids.otherTeam }))).toBe('23503')
  })

  it('rejects invalid mode and outcome values (23514)', async () => {
    const deckId = await newDeck()
    expect(await sqlState(newMatch(deckId, { entryMode: 'partial' }))).toBe('23514')
    expect(await sqlState(newMatch(deckId, { outcome: 'X' }))).toBe('23514')
  })

  it('rejects a duplicate game ordinal and a zero ordinal; deleting a match deletes its games', async () => {
    const [m] = await newMatch(await newDeck())
    const matchId = m?.id ?? ''
    await db.insert(game).values([
      { matchId, ordinal: 1, result: 'W' },
      { matchId, ordinal: 2, result: 'D' },
    ])
    expect(await sqlState(db.insert(game).values({ matchId, ordinal: 2, result: 'L' }))).toBe(
      '23505',
    )
    expect(await sqlState(db.insert(game).values({ matchId, ordinal: 0, result: 'L' }))).toBe(
      '23514',
    )
    await db.delete(match).where(eq(match.id, matchId))
    expect(await db.select().from(game).where(eq(game.matchId, matchId))).toHaveLength(0)
  })

  it('defaults logged_at to database time and version to 1', async () => {
    const [m] = await newMatch(await newDeck())
    const [row] = await db
      .select()
      .from(match)
      .where(eq(match.id, m?.id ?? ''))
    expect(row?.version).toBe(1)
    expect(Math.abs((row?.loggedAt.getTime() ?? 0) - Date.now())).toBeLessThan(60_000)
  })

  it('restricts deleting an archetype or membership a match references (23001 on Postgres 18, 23503 before)', async () => {
    await newMatch(await newDeck())
    expect(RESTRICT_VIOLATION).toContain(
      await sqlState(db.delete(archetype).where(eq(archetype.id, modern.rakdos))),
    )
    expect(RESTRICT_VIOLATION).toContain(
      await sqlState(db.delete(membership).where(eq(membership.id, ids.member))),
    )
  })
})

describe('idempotency and invites', () => {
  it('rejects a duplicate key for the same actor and operation (23505)', async () => {
    const row = {
      actorMembershipId: ids.member,
      operation: 'create_match',
      key: randomUUID(),
      requestHash: 'h1',
      response: { id: 'x' },
    }
    await db.insert(idempotencyRecord).values(row)
    expect(await sqlState(db.insert(idempotencyRecord).values(row))).toBe('23505')
    await db.insert(idempotencyRecord).values({ ...row, operation: 'other' })
  })

  it('stores a unique token hash and rejects a creator from another team', async () => {
    const tokenHash = `hash-${run}`
    await db.insert(invite).values({ teamId: ids.team, creatorMembershipId: ids.member, tokenHash })
    expect(
      await sqlState(
        db.insert(invite).values({ teamId: ids.team, creatorMembershipId: ids.member, tokenHash }),
      ),
    ).toBe('23505')
    expect(
      await sqlState(
        db.insert(invite).values({
          teamId: ids.team,
          creatorMembershipId: ids.otherMember,
          tokenHash: `${tokenHash}-2`,
        }),
      ),
    ).toBe('23503')
  })
})

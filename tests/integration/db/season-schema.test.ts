import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, describe, expect, it } from 'vitest'
import { databaseUrl } from './test-database'
import { upgradeDatabase } from './upgrade-database'

// The season table and team.time_zone (#640). The name length is in length-checks.test.ts.
const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 })
const admin = drizzle(pool)
afterAll(() => pool.end())

const ROLLBACK = 'rollback'

/** Inserts seasons `[teamKey, format, startsOn, endsOn]`, rolls back; the SQLSTATE, or 'ok'. */
async function insertSeasons(...seasons: ['a' | 'b', string, string, string | null][]) {
  const teams = { a: randomUUID(), b: randomUUID() }
  try {
    await admin.transaction(async (tx) => {
      await tx.execute(sql`INSERT INTO team (id, name) VALUES (${teams.a}, 'A'), (${teams.b}, 'B')`)
      for (const [team, format, startsOn, endsOn] of seasons) {
        await tx.execute(sql`INSERT INTO season (team_id, format, name, starts_on, ends_on)
          VALUES (${teams[team]}, ${format}, 'S', ${startsOn}, ${endsOn})`)
      }
      throw new Error(ROLLBACK)
    })
  } catch (err) {
    const e = err as { message: string; cause?: { code?: string } }
    return e.message === ROLLBACK ? 'ok' : e.cause?.code
  }
}

describe('season table (#640)', () => {
  it('refuses a last day before the first day; the same day or none is fine', async () => {
    expect(await insertSeasons(['a', 'modern', '2027-03-01', '2027-02-28'])).toBe('23514')
    expect(await insertSeasons(['a', 'modern', '2027-03-01', '2027-03-01'])).toBe('ok')
    expect(await insertSeasons(['a', 'modern', '2027-03-01', null])).toBe('ok')
  })

  it('refuses two seasons with the same first day in one team and format only', async () => {
    const first = ['a', 'modern', '2027-03-01', null] as const
    expect(await insertSeasons([...first], ['a', 'modern', '2027-03-01', '2027-04-30'])).toBe(
      '23505',
    )
    expect(
      await insertSeasons(
        [...first],
        ['a', 'standard', '2027-03-01', null],
        ['b', 'modern', '2027-03-01', null],
        ['a', 'modern', '2027-03-02', null],
      ),
    ).toBe('ok')
  })

  it('refuses a format that does not exist', async () => {
    expect(await insertSeasons(['a', 'legacy', '2027-03-01', null])).toBe('23503')
  })
})

describe('season migration (#640)', () => {
  const teamAndMatch = async (db: NodePgDatabase) =>
    (
      await db.execute(sql`SELECT to_jsonb(t) - 'time_zone' AS team, to_jsonb(m) AS match
      FROM team t JOIN match m ON m.team_id = t.id`)
    ).rows

  it('applies over a database with teams and matches, and changes no row', async () => {
    let before: unknown
    await upgradeDatabase(
      admin,
      '0009_seasons',
      async (db) => {
        const [teamId, memberId, archetypeId, deckId] = [1, 2, 3, 4].map(() => randomUUID())
        await db.execute(sql`INSERT INTO team (id, name) VALUES (${teamId}, 'T')`)
        await db.execute(sql`INSERT INTO membership (id, team_id, display_name)
          VALUES (${memberId}, ${teamId}, 'M')`)
        await db.execute(sql`INSERT INTO archetype
          (id, team_id, format, display_name, normalized_name, canonical_id)
          VALUES (${archetypeId}, ${teamId}, 'modern', 'A', 'a', ${archetypeId})`)
        await db.execute(sql`INSERT INTO deck
          (id, team_id, owner_membership_id, name, format, archetype_id)
          VALUES (${deckId}, ${teamId}, ${memberId}, 'D', 'modern', ${archetypeId})`)
        await db.execute(sql`INSERT INTO match (team_id, reporter_membership_id, deck_id, format,
            own_archetype_id, opponent_status, entry_mode, outcome)
          VALUES (${teamId}, ${memberId}, ${deckId}, 'modern', ${archetypeId}, 'unknown',
            'match_only', 'W')`)
        before = await teamAndMatch(db)
        expect(before).toHaveLength(1)
      },
      async (db) => {
        expect(await teamAndMatch(db)).toEqual(before)
        expect((await db.execute(sql`SELECT time_zone FROM team`)).rows).toEqual([
          { time_zone: null },
        ])
      },
    )
  }, 20_000)
})

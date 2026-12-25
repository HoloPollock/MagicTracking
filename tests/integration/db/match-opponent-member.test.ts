import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, describe, expect, it } from 'vitest'
import { databaseUrl } from './test-database'
import { seedMatch, upgradeDatabase } from './upgrade-database'

// Migration 0007 (#419). Global setup already applied it to an empty database; this proves it
// also applies over existing matches, and that the FK keeps the teammate in the match's team.
const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 })
const admin = drizzle(pool)
afterAll(() => pool.end())

const sqlState = (err: unknown) => {
  const e = err as { code?: string; cause?: { code?: string } }
  return e.cause?.code ?? e.code
}

describe('match opponent member migration', () => {
  it('applies over a database that already has matches; they stay without a teammate', async () => {
    await upgradeDatabase(admin, '0007_match_opponent_member', seedMatch, async (db) => {
      const { rows } = await db.execute(sql`SELECT opponent_member_id FROM match`)
      expect(rows).toEqual([{ opponent_member_id: null }])
    })
  }, 20_000)

  it('rejects a teammate from another team, and deleting a member a match names', async () => {
    const state = await admin
      .transaction(async (tx) => {
        const [teamA, teamB, me, mate, other, archetypeId, deckId, matchId] = Array.from(
          { length: 8 },
          () => randomUUID(),
        )
        await tx.execute(sql`INSERT INTO team (id, name) VALUES (${teamA}, 'A'), (${teamB}, 'B')`)
        await tx.execute(sql`INSERT INTO membership (id, team_id, display_name)
          VALUES (${me}, ${teamA}, 'Me'), (${mate}, ${teamA}, 'Mate'), (${other}, ${teamB}, 'O')`)
        await tx.execute(sql`INSERT INTO archetype
          (id, team_id, format, display_name, normalized_name, canonical_id)
          VALUES (${archetypeId}, ${teamA}, 'modern', 'A', 'a', ${archetypeId})`)
        await tx.execute(sql`INSERT INTO deck (id, team_id, owner_membership_id, name, format, archetype_id)
          VALUES (${deckId}, ${teamA}, ${me}, 'D', 'modern', ${archetypeId})`)
        await tx.execute(sql`INSERT INTO match (id, team_id, reporter_membership_id, deck_id, format,
            own_archetype_id, opponent_status, entry_mode, outcome, opponent_member_id)
          VALUES (${matchId}, ${teamA}, ${me}, ${deckId}, 'modern', ${archetypeId}, 'unknown',
            'match_only', 'W', ${mate})`)
        const attempt = async (q: ReturnType<typeof sql>) => {
          await tx.execute(sql`SAVEPOINT s`)
          try {
            await tx.execute(q)
            return 'ok'
          } catch (err) {
            await tx.execute(sql`ROLLBACK TO SAVEPOINT s`)
            return sqlState(err)
          }
        }
        const results = {
          otherTeam: await attempt(
            sql`UPDATE match SET opponent_member_id = ${other} WHERE id = ${matchId}`,
          ),
          deleteNamed: await attempt(sql`DELETE FROM membership WHERE id = ${mate}`),
        }
        throw Object.assign(new Error('rollback'), { results })
      })
      .catch((e: { results?: Record<string, string | undefined> }) => e.results)
    expect(state?.otherTeam).toBe('23503')
    // Postgres 18 reports a blocked RESTRICT delete as 23001 (docs/LEARNINGS.md).
    expect(['23001', '23503']).toContain(state?.deleteNamed)
  })
})

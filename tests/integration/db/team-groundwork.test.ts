import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, describe, expect, it } from 'vitest'
import { databaseUrl } from './test-database'
import { seedTeam, upgradeDatabase } from './upgrade-database'

// Migration 0008 (#447). Global setup already applied it to an empty database; this proves it
// applies over existing data, and that the new constraints hold.
const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 })
const admin = drizzle(pool)
afterAll(() => pool.end())

const sqlState = (err: unknown) => {
  const e = err as { code?: string; cause?: { code?: string } }
  return e.cause?.code ?? e.code
}

describe('team groundwork migration', () => {
  it('applies over existing data without rewriting teams; preferences get their team', async () => {
    let a: Awaited<ReturnType<typeof seedTeam>>
    let c: typeof a
    await upgradeDatabase(
      admin,
      '0008_team_multi_groundwork',
      async (db) => {
        a = await seedTeam(db)
        await db.execute(sql`INSERT INTO member_preference (membership_id, last_deck_id)
          VALUES (${a.memberId}, ${a.deckId})`)
        // Allowed before 0008: a preference pointing at another team's deck. The migration clears it.
        c = await seedTeam(db)
        await db.execute(sql`INSERT INTO member_preference (membership_id, last_deck_id)
          VALUES (${c.memberId}, ${a.deckId})`)
      },
      async (db) => {
        expect(
          (await db.execute(sql`SELECT created_by_user_id, emptied_at FROM team`)).rows,
        ).toEqual([
          { created_by_user_id: null, emptied_at: null },
          { created_by_user_id: null, emptied_at: null },
        ])
        const prefs = await db.execute(sql`SELECT membership_id, team_id, last_deck_id
          FROM member_preference`)
        expect(prefs.rows).toHaveLength(2)
        expect(prefs.rows).toEqual(
          expect.arrayContaining([
            { membership_id: a.memberId, team_id: a.teamId, last_deck_id: a.deckId },
            { membership_id: c.memberId, team_id: c.teamId, last_deck_id: null },
          ]),
        )
        // The previous app version's insert (no team_id) still works: the trigger fills it.
        const b = await seedTeam(db)
        await db.execute(sql`INSERT INTO member_preference (membership_id, last_deck_id)
          VALUES (${b.memberId}, ${b.deckId})`)
        expect(
          (
            await db.execute(
              sql`SELECT team_id FROM member_preference WHERE membership_id = ${b.memberId}`,
            )
          ).rows,
        ).toEqual([{ team_id: b.teamId }])
      },
    )
  }, 20_000)

  it('adds both team columns and their indexes', async () => {
    const cols = await admin.execute(sql`SELECT column_name, data_type, is_nullable
      FROM information_schema.columns
      WHERE table_name = 'team' AND column_name IN ('created_by_user_id', 'emptied_at')
      ORDER BY column_name`)
    expect(cols.rows).toEqual([
      { column_name: 'created_by_user_id', data_type: 'text', is_nullable: 'YES' },
      { column_name: 'emptied_at', data_type: 'timestamp with time zone', is_nullable: 'YES' },
    ])
    const idx = await admin.execute(sql`SELECT indexname, indexdef FROM pg_indexes
      WHERE tablename = 'team' AND indexname IN ('team_created_by_user_id_idx', 'team_emptied_at_idx')
      ORDER BY indexname`)
    expect(idx.rows.map((r) => r.indexname)).toEqual([
      'team_created_by_user_id_idx',
      'team_emptied_at_idx',
    ])
    expect(String(idx.rows[1]?.indexdef)).toContain('WHERE (emptied_at IS NOT NULL)')
  })

  it("rejects a preference for another team's deck, and a deck delete clears only the deck", async () => {
    const state = await admin
      .transaction(async (tx) => {
        const a = await seedTeam(tx)
        const b = await seedTeam(tx)
        // In a savepoint, so the failure doesn't abort the outer transaction.
        const crossTeam = await tx
          .transaction((sp) =>
            sp.execute(sql`INSERT INTO member_preference (membership_id, last_deck_id)
              VALUES (${a.memberId}, ${b.deckId})`),
          )
          .then(
            () => 'inserted',
            (e: unknown) => sqlState(e),
          )
        await tx.execute(sql`INSERT INTO member_preference (membership_id, last_deck_id)
          VALUES (${a.memberId}, ${a.deckId})`)
        // Even a team_id sent explicitly is replaced by the membership's team.
        await tx.execute(sql`UPDATE member_preference SET team_id = ${b.teamId}
          WHERE membership_id = ${a.memberId}`)
        await tx.execute(sql`DELETE FROM deck WHERE id = ${a.deckId}`)
        const row = await tx.execute(sql`SELECT team_id, last_deck_id FROM member_preference
          WHERE membership_id = ${a.memberId}`)
        throw Object.assign(new Error('rollback'), {
          crossTeam,
          row: row.rows[0],
          teamId: a.teamId,
        })
      })
      .catch((e: { crossTeam: unknown; row: unknown; teamId: string }) => e)
    expect(state.crossTeam).toBe('23503')
    expect(state.row).toEqual({ team_id: state.teamId, last_deck_id: null })
  })
})

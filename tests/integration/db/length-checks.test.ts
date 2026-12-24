import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, describe, expect, it } from 'vitest'
import { ARCHETYPE_NAME_MAX } from '../../../shared/contracts/archetypes'
import { MEMBER_NAME_MAX, TEAM_NAME_MAX } from '../../../shared/contracts/common'
import { DECK_NAME_MAX } from '../../../shared/contracts/decks'
import { NOTE_MAX } from '../../../shared/contracts/matches'
import { SEASON_NAME_MAX } from '../../../shared/contracts/seasons'
import { databaseUrl } from './test-database'

// Length CHECKs from migration 0005 (#262), on the database global-setup migrated.
const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 })
const db = drizzle(pool)
afterAll(() => pool.end())

const LIMITS = [
  { constraint: 'team_name_length_ck', min: 1, max: TEAM_NAME_MAX },
  { constraint: 'membership_display_name_length_ck', min: 1, max: MEMBER_NAME_MAX },
  { constraint: 'archetype_display_name_length_ck', min: 0, max: ARCHETYPE_NAME_MAX },
  { constraint: 'deck_name_length_ck', min: 0, max: DECK_NAME_MAX },
  { constraint: 'match_note_length_ck', min: 0, max: NOTE_MAX },
  { constraint: 'season_name_length_ck', min: 1, max: SEASON_NAME_MAX },
] as const
type Column = (typeof LIMITS)[number]['constraint']

/**
 * Inserts one row of each kind inside a transaction that always rolls back, with `text` in the
 * column under test. Returns the SQLSTATE, or 'ok'. Multi-byte text proves the check counts
 * characters, not bytes.
 */
async function insertWith(column: Column, text: string): Promise<string> {
  const name = (c: Column, fallback: string) => (c === column ? text : fallback)
  try {
    await db.transaction(async (tx) => {
      const teamId = randomUUID()
      const memberId = randomUUID()
      const archetypeId = randomUUID()
      const deckId = randomUUID()
      await tx.execute(
        sql`INSERT INTO team (id, name) VALUES (${teamId}, ${name('team_name_length_ck', 'T')})`,
      )
      await tx.execute(sql`INSERT INTO membership (id, team_id, display_name)
        VALUES (${memberId}, ${teamId}, ${name('membership_display_name_length_ck', 'M')})`)
      await tx.execute(sql`INSERT INTO archetype
        (id, team_id, format, display_name, normalized_name, canonical_id)
        VALUES (${archetypeId}, ${teamId}, 'modern',
          ${name('archetype_display_name_length_ck', 'A')}, ${archetypeId}, ${archetypeId})`)
      await tx.execute(sql`INSERT INTO deck (id, team_id, owner_membership_id, name, format, archetype_id)
        VALUES (${deckId}, ${teamId}, ${memberId}, ${name('deck_name_length_ck', 'D')}, 'modern',
          ${archetypeId})`)
      await tx.execute(sql`INSERT INTO match (team_id, reporter_membership_id, deck_id, format,
          own_archetype_id, opponent_status, entry_mode, outcome, note)
        VALUES (${teamId}, ${memberId}, ${deckId}, 'modern', ${archetypeId}, 'unknown',
          'match_only', 'W', ${name('match_note_length_ck', 'n')})`)
      await tx.execute(sql`INSERT INTO season (team_id, format, name, starts_on)
        VALUES (${teamId}, 'modern', ${name('season_name_length_ck', 'S')}, '2027-01-04')`)
      throw new Error('rollback')
    })
  } catch (err) {
    const e = err as { message?: string; code?: string; cause?: { code?: string } }
    if (e.message === 'rollback') return 'ok'
    return e.cause?.code ?? e.code ?? String(err)
  }
  return 'no rollback'
}

describe('length CHECKs match the shared contract (#262)', () => {
  it('each CHECK in the database uses its shared constant', async () => {
    const { rows } = await db.execute<{ conname: string; def: string }>(
      sql`SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
          WHERE conname LIKE '%\\_length\\_ck'`,
    )
    const defs = Object.fromEntries(rows.map((r) => [r.conname, r.def]))
    expect(Object.keys(defs).sort()).toEqual(LIMITS.map((l) => l.constraint).sort())
    for (const { constraint, min, max } of LIMITS) {
      const bounds = defs[constraint]?.match(/\d+/g)?.map(Number)
      expect(bounds, constraint).toEqual(min ? [min, max] : [max])
    }
  })

  it.each(LIMITS)('$constraint: the maximum fits, one more is refused', async (limit) => {
    expect(await insertWith(limit.constraint, 'é'.repeat(limit.max))).toBe('ok')
    expect(await insertWith(limit.constraint, 'é'.repeat(limit.max + 1))).toBe('23514')
    if (limit.min) expect(await insertWith(limit.constraint, '')).toBe('23514')
  })
})

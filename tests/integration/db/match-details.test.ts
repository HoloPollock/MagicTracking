import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, expect, it } from 'vitest'
import { databaseUrl } from './test-database'
import { seedMatch, upgradeDatabase } from './upgrade-database'

// Migration 0010 (#549). Global setup already applied it to an empty database.
const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 })
const admin = drizzle(pool)
afterAll(() => pool.end())

it('match details apply over a database with matches, which stay unspecified', async () => {
  await upgradeDatabase(admin, '0010_match_details', seedMatch, async (db) => {
    const { rows } = await db.execute(
      sql`SELECT outcome, version, platform, play_context, play_draw FROM match`,
    )
    expect(rows).toEqual([
      { outcome: 'W', version: 1, platform: null, play_context: null, play_draw: null },
    ])
  })
}, 20_000)

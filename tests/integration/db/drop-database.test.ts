import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, expect, it } from 'vitest'
import { dropDatabase } from './drop-database'
import { databaseUrl } from './test-database'

const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 })
afterAll(async () => {
  await pool.end()
})

it('drops a database another session still holds open, as Neon’s pooler does (#346)', async () => {
  const name = `drop_${Math.random().toString(36).slice(2, 8)}`
  const admin = drizzle(pool)
  await admin.execute(sql.raw(`CREATE DATABASE ${name}`))
  const url = new URL(databaseUrl)
  url.pathname = `/${name}`
  const holder = new pg.Client({ connectionString: url.toString() })
  // Direct connections get 57P01 when FORCE ends the session; behind a pooler the client never does.
  holder.on('error', () => undefined)
  await holder.connect()
  try {
    await dropDatabase(admin, name)
    const { rows } = await pool.query('SELECT 1 FROM pg_database WHERE datname = $1', [name])
    expect(rows).toEqual([])
    // The plain drop waited on this session and failed with 55006; FORCE then ended it, so the
    // holder can no longer reach the database (it never sees an error event over a pooler, #351).
    await expect(holder.query('SELECT 1')).rejects.toThrow(/does not exist|not queryable/)
  } finally {
    await holder.end().catch(() => undefined)
  }
}, 20_000)

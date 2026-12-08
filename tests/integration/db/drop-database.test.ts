import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, expect, inject, it } from 'vitest'
import { dropDatabase } from './drop-database'

const pool = new pg.Pool({ connectionString: inject('databaseUrl'), max: 1 })
afterAll(async () => {
  await pool.end()
})

it('drops a database another session still holds open, as Neon’s pooler does (#346)', async () => {
  const name = `drop_${Math.random().toString(36).slice(2, 8)}`
  const admin = drizzle(pool)
  await admin.execute(sql.raw(`CREATE DATABASE ${name}`))
  const url = new URL(inject('databaseUrl'))
  url.pathname = `/${name}`
  const holder = new pg.Client({ connectionString: url.toString() })
  const ended = new Promise((resolve) => holder.on('error', resolve))
  await holder.connect()
  try {
    await dropDatabase(admin, name)
    const { rows } = await pool.query('SELECT 1 FROM pg_database WHERE datname = $1', [name])
    expect(rows).toEqual([])
    // The plain drop waited on this session and failed with 55006; FORCE then ended it.
    expect(await ended).toMatchObject({ code: '57P01' })
  } finally {
    await holder.end().catch(() => undefined)
  }
}, 20_000)

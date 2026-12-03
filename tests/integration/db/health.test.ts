import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, describe, expect, inject, it } from 'vitest'
import { readDatabaseHealth } from '../../../server/db/health'
import { AppError, toErrorResponse } from '../../../server/utils/errors'

const pool = new pg.Pool({ connectionString: inject('databaseUrl'), max: 1 })
afterAll(async () => {
  await pool.end()
})

describe('readDatabaseHealth', () => {
  it('returns the newest applied migration: its hash and journal time', async () => {
    const journal = JSON.parse(readFileSync('db/migrations/meta/_journal.json', 'utf8')) as {
      entries: { tag: string; when: number }[]
    }
    const latest = journal.entries.at(-1)
    if (!latest) throw new Error('no migrations')
    const sqlText = readFileSync(`db/migrations/${latest.tag}.sql`, 'utf8')
    expect(await readDatabaseHealth(drizzle(pool))).toEqual({
      status: 'ok',
      migration: {
        id: createHash('sha256').update(sqlText).digest('hex'),
        createdAt: new Date(latest.when).toISOString(),
      },
    })
  })

  it('reports unavailable for a reachable database with no applied migrations', async () => {
    const name = `health_${Math.random().toString(36).slice(2, 8)}`
    const admin = drizzle(pool)
    await admin.execute(sql.raw(`CREATE DATABASE ${name}`))
    const url = new URL(inject('databaseUrl'))
    url.pathname = `/${name}`
    const empty = new pg.Pool({ connectionString: url.toString(), max: 1 })
    try {
      const db = drizzle(empty)
      // No migrations table at all, then an empty one.
      expect(await readDatabaseHealth(db).catch((e: unknown) => (e as AppError).code)).toBe(
        'unavailable',
      )
      await db.execute(sql`CREATE SCHEMA drizzle`)
      await db.execute(
        sql`CREATE TABLE drizzle.__drizzle_migrations (id serial, hash text, created_at bigint)`,
      )
      expect(await readDatabaseHealth(db).catch((e: unknown) => (e as AppError).code)).toBe(
        'unavailable',
      )
    } finally {
      await empty.end()
      await admin.execute(sql.raw(`DROP DATABASE IF EXISTS ${name}`))
    }
  })

  it('reports unavailable instead of hanging when the database is slow', async () => {
    const slow = { execute: () => new Promise(() => {}) } as unknown as Parameters<
      typeof readDatabaseHealth
    >[0]
    const started = Date.now()
    expect(await readDatabaseHealth(slow, 50).catch((e: unknown) => (e as AppError).code)).toBe(
      'unavailable',
    )
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it('becomes a generic 503 when the database is unreachable', async () => {
    // Port 1 on localhost: nothing listens there.
    const dead = new pg.Pool({
      connectionString: 'postgres://postgres@127.0.0.1:1/postgres',
      connectionTimeoutMillis: 2000,
      max: 1,
    })
    try {
      const err = await readDatabaseHealth(drizzle(dead)).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(AppError)
      const { status, body } = toErrorResponse(err, 'rid-1')
      expect(status).toBe(503)
      expect(body).toEqual({
        error: {
          code: 'unavailable',
          message: 'The database is not reachable.',
          requestId: 'rid-1',
        },
      })
      expect(JSON.stringify(body)).not.toMatch(/ECONNREFUSED|127\.0\.0\.1|postgres/)
    } finally {
      await dead.end()
    }
  })
})

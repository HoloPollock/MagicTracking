import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { readDatabaseHealth } from '../../../server/db/health'
import { AppError, toErrorResponse } from '../../../server/utils/errors'
import { dropDatabase } from './drop-database'
import { databaseUrl } from './test-database'

const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 })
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

  // Longer timeout: on Neon, creating, connecting to, and dropping a database takes seconds (#346).
  it('reports unavailable for a reachable database with no applied migrations', async () => {
    const name = `health_${Math.random().toString(36).slice(2, 8)}`
    const admin = drizzle(pool)
    await admin.execute(sql.raw(`CREATE DATABASE ${name}`))
    const url = new URL(databaseUrl)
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
      await dropDatabase(admin, name)
    }
  }, 20_000)

  it('reports unavailable instead of hanging when the database is slow', async () => {
    const slow = { transaction: () => new Promise(() => {}) } as unknown as Parameters<
      typeof readDatabaseHealth
    >[0]
    const started = Date.now()
    expect(await readDatabaseHealth(slow, 50).catch((e: unknown) => (e as AppError).code)).toBe(
      'unavailable',
    )
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it('cancels timed-out checks in Postgres, so they cannot exhaust the pool (#117 QA)', async () => {
    // Its own migrated database: the lock below must not reach other test files that share the
    // integration database, such as the built server's health check (#126).
    const name = `health_lock_${Math.random().toString(36).slice(2, 8)}`
    const admin = drizzle(pool)
    await admin.execute(sql.raw(`CREATE DATABASE ${name}`))
    const url = new URL(databaseUrl)
    url.pathname = `/${name}`
    const own = new pg.Pool({ connectionString: url.toString(), max: 1 })
    try {
      await migrate(drizzle(own), { migrationsFolder: 'db/migrations' })
      // Stand-in for a slow database: hold a lock on the migrations table from another session.
      const locker = await own.connect()
      try {
        await locker.query('BEGIN')
        await locker.query('LOCK TABLE drizzle.__drizzle_migrations IN ACCESS EXCLUSIVE MODE')
        const healthPool = new pg.Pool({ connectionString: url.toString(), max: 5 })
        try {
          const db = drizzle(healthPool)
          const results = await Promise.allSettled(
            Array.from({ length: 6 }, () => readDatabaseHealth(db)),
          )
          expect(results.every((r) => r.status === 'rejected')).toBe(true)
          // The lock is still held, yet Postgres cancelled the checks and the pool serves other work.
          const started = Date.now()
          await healthPool.query('select 1')
          expect(Date.now() - started).toBeLessThan(1000)
        } finally {
          await healthPool.end()
        }
      } finally {
        await locker.query('ROLLBACK')
        locker.release()
      }
    } finally {
      await own.end()
      await dropDatabase(admin, name)
    }
  }, 20_000)

  it('logs only a failure category, never driver details', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const dead = new pg.Pool({
      connectionString: 'postgres://postgres@127.0.0.1:1/postgres',
      connectionTimeoutMillis: 2000,
      max: 1,
    })
    try {
      await readDatabaseHealth(drizzle(dead)).catch(() => undefined)
      const slow = { transaction: () => new Promise(() => {}) } as unknown as Parameters<
        typeof readDatabaseHealth
      >[0]
      await readDatabaseHealth(slow, 50).catch(() => undefined)
      expect(warn.mock.calls.map((c) => String(c[0]))).toEqual([
        '[health/db] unavailable reason=connect',
        '[health/db] unavailable reason=timeout',
      ])
    } finally {
      warn.mockRestore()
      await dead.end()
    }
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

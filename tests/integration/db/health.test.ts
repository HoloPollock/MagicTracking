import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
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

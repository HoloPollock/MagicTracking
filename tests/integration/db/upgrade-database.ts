import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { dropDatabase } from './drop-database'
import { databaseUrl } from './test-database'

/**
 * Proves a migration over existing data: in a new database, applies every migration before `tag`,
 * runs `seed`, applies the rest, then runs `check`.
 */
export async function upgradeDatabase(
  admin: NodePgDatabase,
  tag: string,
  seed: (db: NodePgDatabase) => Promise<unknown>,
  check: (db: NodePgDatabase) => Promise<unknown>,
) {
  // A copy of the migrations folder whose journal stops before `tag`.
  const before = mkdtempSync(join(tmpdir(), 'mt-migrations-'))
  cpSync('db/migrations', before, { recursive: true })
  const journalPath = join(before, 'meta', '_journal.json')
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] }
  const at = journal.entries.findIndex((e) => e.tag === tag)
  if (at < 1) throw new Error(`No migration ${tag} with one before it`)
  writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, at) }))

  const name = `upgrade_${Math.random().toString(36).slice(2, 8)}`
  await admin.execute(sql.raw(`CREATE DATABASE ${name}`))
  const url = new URL(databaseUrl)
  url.pathname = `/${name}`
  const own = new pg.Pool({ connectionString: url.toString(), max: 1 })
  try {
    const db = drizzle(own)
    await migrate(db, { migrationsFolder: before })
    await seed(db)
    await migrate(db, { migrationsFolder: 'db/migrations' })
    await check(db)
  } finally {
    await own.end()
    await dropDatabase(admin, name)
    rmSync(before, { recursive: true, force: true })
  }
}

import { randomUUID } from 'node:crypto'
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

/** A team with one member, archetype, and deck; returns their ids. */
export async function seedTeam(db: NodePgDatabase) {
  const [teamId, memberId, archetypeId, deckId] = [1, 2, 3, 4].map(() => randomUUID())
  await db.execute(sql`INSERT INTO team (id, name) VALUES (${teamId}, 'T')`)
  await db.execute(sql`INSERT INTO membership (id, team_id, display_name)
    VALUES (${memberId}, ${teamId}, 'M')`)
  await db.execute(sql`INSERT INTO archetype
    (id, team_id, format, display_name, normalized_name, canonical_id)
    VALUES (${archetypeId}, ${teamId}, 'modern', 'A', 'a', ${archetypeId})`)
  await db.execute(sql`INSERT INTO deck
    (id, team_id, owner_membership_id, name, format, archetype_id)
    VALUES (${deckId}, ${teamId}, ${memberId}, 'D', 'modern', ${archetypeId})`)
  return { teamId, memberId, archetypeId, deckId }
}

/** `seedTeam` plus one match, in the columns that every migration since 0001 has. */
export async function seedMatch(db: NodePgDatabase) {
  const { teamId, memberId, archetypeId, deckId } = await seedTeam(db)
  await db.execute(sql`INSERT INTO match (team_id, reporter_membership_id, deck_id, format,
      own_archetype_id, opponent_status, entry_mode, outcome)
    VALUES (${teamId}, ${memberId}, ${deckId}, 'modern', ${archetypeId}, 'unknown',
      'match_only', 'W')`)
}

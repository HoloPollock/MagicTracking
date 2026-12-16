import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PLAYERS, TEAM } from '../../../db/seed/data'
import expected from '../../../db/seed/expected-results.json'
import { seed, seededMatches } from '../../../db/seed/seed'
import { summarizeRecord } from '../../../shared/domain/record-summary'
import { databaseUrl } from './test-database'

const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 })
const db = drizzle(pool)

// Scoped to the seed's own rows: other integration files write to the same database in parallel.
async function counts() {
  const users = sql.raw(`('${PLAYERS.map((p) => p.userId).join("','")}')`)
  const queries = {
    team: sql`SELECT count(*) AS n FROM team WHERE id = ${TEAM.id}`,
    membership: sql`SELECT count(*) AS n FROM membership WHERE team_id = ${TEAM.id}`,
    user: sql`SELECT count(*) AS n FROM "user" WHERE id IN ${users}`,
    account: sql`SELECT count(*) AS n FROM account WHERE user_id IN ${users}`,
    archetype: sql`SELECT count(*) AS n FROM archetype WHERE team_id = ${TEAM.id}`,
    deck: sql`SELECT count(*) AS n FROM deck WHERE team_id = ${TEAM.id}`,
    match: sql`SELECT count(*) AS n FROM match WHERE team_id = ${TEAM.id}`,
    game: sql`SELECT count(*) AS n FROM game g JOIN match m ON m.id = g.match_id WHERE m.team_id = ${TEAM.id}`,
  }
  const out: Record<string, number> = {}
  for (const [name, query] of Object.entries(queries)) {
    const { rows } = await db.execute<{ n: string }>(query)
    out[name] = Number(rows[0]?.n)
  }
  return out
}

beforeAll(async () => {
  await seed(db)
})
afterAll(async () => {
  await pool.end()
})

describe('seed', () => {
  it('is idempotent: a second run changes no row counts', async () => {
    const before = await counts()
    expect(before).toMatchObject({
      team: 1,
      membership: 5,
      user: 5,
      archetype: 8,
      deck: 6,
      match: 15,
    })
    await seed(db)
    expect(await counts()).toEqual(before)
  })

  it('matches the committed expected-results fixture per player and for the team', async () => {
    const { rows } = await db.execute<{ name: string; outcome: string; n: string }>(sql`
      SELECT m.display_name AS name, x.outcome, count(*) AS n
      FROM match x JOIN membership m ON m.id = x.reporter_membership_id
      WHERE x.team_id = ${TEAM.id} GROUP BY 1, 2`)
    const record = (filter: (r: (typeof rows)[number]) => boolean) => {
      const sum = (o: string) =>
        rows.filter((r) => filter(r) && r.outcome === o).reduce((s, r) => s + Number(r.n), 0)
      return summarizeRecord({ wins: sum('W'), losses: sum('L'), draws: sum('D') })
    }
    for (const p of PLAYERS) {
      expect(record((r) => r.name === p.displayName)).toEqual(
        expected.players[p.displayName as keyof typeof expected.players],
      )
    }
    expect(record(() => true)).toEqual(expected.team)
  })

  it('stores the games of each match in order, exactly as the seed data lists them', async () => {
    const { rows } = await db.execute<{ match_id: string; results: string }>(sql`
      SELECT g.match_id, string_agg(g.result, '' ORDER BY g.ordinal) AS results
      FROM game g JOIN match m ON m.id = g.match_id WHERE m.team_id = ${TEAM.id} GROUP BY 1`)
    const stored = Object.fromEntries(rows.map((r) => [r.match_id, r.results]))
    for (const m of seededMatches()) {
      expect(stored[m.id]).toBe(m.result.mode === 'games' ? m.result.games.join('') : undefined)
    }
  })

  it('stores only synthetic identities with empty password, token, and profile columns', async () => {
    const ids = PLAYERS.map((p) => p.userId)
    const { rows } = await db.execute<Record<string, unknown>>(sql`
      SELECT u.email, u.image, a.password, a.access_token, a.refresh_token, a.id_token, a.scope
      FROM "user" u JOIN account a ON a.user_id = u.id WHERE u.id IN ${sql.raw(`('${ids.join("','")}')`)}`)
    expect(rows).toHaveLength(PLAYERS.length)
    for (const r of rows) {
      expect(String(r.email)).toMatch(/^google-seed-user-[a-z]@users\.invalid$/)
      expect([r.image, r.password, r.access_token, r.refresh_token, r.id_token, r.scope]).toEqual([
        null,
        null,
        null,
        null,
        null,
        null,
      ])
    }
  })

  it('has the roles, one removed member, the merged alias, and one archived deck', async () => {
    const { rows: roles } = await db.execute<{ role: string; status: string }>(
      sql`SELECT role, status FROM membership WHERE team_id = ${TEAM.id}`,
    )
    expect(roles.filter((r) => r.role === 'admin')).toHaveLength(1)
    expect(roles.filter((r) => r.role === 'team_sharer')).toHaveLength(1)
    expect(roles.filter((r) => r.status === 'removed')).toHaveLength(1)
    const { rows: aliases } = await db.execute(
      sql`SELECT 1 FROM archetype WHERE team_id = ${TEAM.id} AND canonical_id <> id`,
    )
    expect(aliases).toHaveLength(1)
    const { rows: archived } = await db.execute(
      sql`SELECT 1 FROM deck WHERE team_id = ${TEAM.id} AND archived_at IS NOT NULL`,
    )
    expect(archived).toHaveLength(1)
  })
})

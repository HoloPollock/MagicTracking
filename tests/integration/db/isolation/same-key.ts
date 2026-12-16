import pg from 'pg'
import { afterAll, expect, it } from 'vitest'
import { databaseUrl } from '../test-database'

/**
 * Run by two test files: both insert a team with the same primary key. On a shared database one
 * of them would fail with a unique violation; each file's own database (#483) lets both pass.
 */
export function sameKeyInBothFiles() {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 })
  afterAll(() => pool.end())

  it('inserts a row whose unique key the other file also inserts', async () => {
    const id = '00000000-0000-4000-8000-000000000483'
    await pool.query('INSERT INTO team (id, name) VALUES ($1, $2)', [id, 'Isolation'])
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM team')
    expect(rows[0].n).toBe(1) // the clone starts empty and sees no other file's teams
  })
}

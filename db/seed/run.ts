/**
 * Fills a dev or preview database with synthetic data (#102). Safe to run twice; existing seed
 * rows are skipped, not repaired. Refuses without SEED_TARGET=dev, in production, or when the
 * DATABASE_URL host is neither local nor SEED_DATABASE_HOST. See tests/README.md.
 */
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { assertSeedAllowed, seed } from './seed'

const host = assertSeedAllowed(process.env)
console.log(`Seeding synthetic dev data into ${host}…`)
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 })
try {
  await seed(drizzle(pool))
  console.log('Seeded synthetic dev data.')
} finally {
  await pool.end()
}

/**
 * `SEED_TARGET=dev DATABASE_URL=<dev database> bun run db:seed`: fills a dev or preview database
 * with synthetic data (#102). Safe to run twice. Refuses without SEED_TARGET=dev or in production.
 * Locally: start any Postgres, run the migrations (`npx drizzle-kit migrate`), then this.
 */
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { assertSeedAllowed, seed } from './seed'

assertSeedAllowed(process.env)
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 })
try {
  await seed(drizzle(pool))
  console.log('Seeded synthetic dev data.')
} finally {
  await pool.end()
}

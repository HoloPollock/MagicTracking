import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'

// One small pool per server process (BACKEND_ARCHITECTURE §4); never one per request.
const connectionString = process.env.DATABASE_URL
if (!connectionString) throw new Error('DATABASE_URL is not set')

// A bounded wait for a free or new connection, so a stuck database fails requests instead of hanging them.
export const pool = new pg.Pool({ connectionString, max: 5, connectionTimeoutMillis: 5000 })
export const db = drizzle(pool)

import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { withVerifiedTls } from './tls'

// One small pool per server process (BACKEND_ARCHITECTURE §4); never one per request.
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set')
const connectionString = withVerifiedTls(process.env.DATABASE_URL)

// A bounded wait for a free or new connection, so a stuck database fails requests instead of hanging them.
export const pool = new pg.Pool({ connectionString, max: 5, connectionTimeoutMillis: 5000 })
export const db = drizzle(pool)

import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { withVerifiedTls } from './tls'

// One small pool per server process (BACKEND_ARCHITECTURE §4); never one per request.
const url = process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_URL is not set')
const connectionString = withVerifiedTls(url)

// A bounded wait for a free or new connection, so a stuck database fails requests instead of hanging them.
// 10 s leaves room for a scaled-to-zero Neon compute to wake (#412), well under Vercel's 300 s default function timeout.
export const pool = new pg.Pool({ connectionString, max: 5, connectionTimeoutMillis: 10_000 })
export const db = drizzle(pool)

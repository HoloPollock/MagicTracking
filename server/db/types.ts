import type { NodePgDatabase } from 'drizzle-orm/node-postgres'

/** A transaction handle from `db.transaction`. */
export type Tx = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0]

/** Either the pool-backed database or an open transaction; queries work the same on both. */
export type Db = NodePgDatabase | Tx

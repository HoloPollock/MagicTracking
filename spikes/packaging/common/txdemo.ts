// Shared by all three spike apps: one transaction that commits, one that rolls back.
// Uses `pg` (node-postgres), the production driver, against PGlite's socket server.
import pg from "pg";

let pool: pg.Pool | undefined;
function getPool(): pg.Pool {
  pool ??= new pg.Pool({
    connectionString: process.env.DATABASE_URL ?? "postgres://postgres@127.0.0.1:55432/postgres",
    max: 1,
  });
  return pool;
}

async function inTransaction<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function txDemo() {
  const p = getPool();
  await p.query("CREATE TABLE IF NOT EXISTS spike_tx (id serial PRIMARY KEY, label text NOT NULL)");
  await p.query("TRUNCATE spike_tx");

  await inTransaction((c) => c.query("INSERT INTO spike_tx (label) VALUES ('committed')"));

  let rolledBack = false;
  try {
    await inTransaction(async (c) => {
      await c.query("INSERT INTO spike_tx (label) VALUES ('should-roll-back')");
      throw new Error("forced failure inside transaction");
    });
  } catch {
    rolledBack = true;
  }

  const { rows } = await p.query<{ label: string }>("SELECT label FROM spike_tx ORDER BY id");
  return { rolledBack, rows: rows.map((r) => r.label) };
}

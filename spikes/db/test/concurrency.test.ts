// Two transactions race to insert the same unique key (the idempotent-create race).
// Real Postgres: B blocks on A's uncommitted row, then gets 23505 when A commits.
import { describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import pg from "pg";

async function race(pool: pg.Pool) {
  await pool.query("DROP TABLE IF EXISTS race; CREATE TABLE race (k text PRIMARY KEY)");
  const a = await pool.connect();
  const b = await pool.connect();
  const log: string[] = [];
  await a.query("BEGIN");
  await a.query("INSERT INTO race VALUES ('key-1')");
  log.push("A inserted (uncommitted)");
  await b.query("BEGIN");
  const bInsert = b
    .query("INSERT INTO race VALUES ('key-1')")
    .then(() => log.push("B insert succeeded"))
    .catch((e: { code?: string }) => log.push(`B insert failed ${e.code}`));
  await new Promise((r) => setTimeout(r, 300));
  log.push("A commits");
  await a.query("COMMIT");
  await bInsert;
  await b.query("ROLLBACK").catch(() => undefined);
  a.release();
  b.release();
  return log;
}

describe("concurrent unique insert", () => {
  it.skipIf(!process.env.SPIKE_LOCAL_PG_URL)("local PostgreSQL 16", async () => {
    const pool = new pg.Pool({ connectionString: process.env.SPIKE_LOCAL_PG_URL, max: 4 });
    const log = await race(pool);
    console.log("[local PG 16]", log.join(" → "));
    expect(log).toEqual(["A inserted (uncommitted)", "A commits", "B insert failed 23505"]);
    await pool.end();
  });

  it("PGlite socket server", async () => {
    const db = new PGlite();
    const server = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 4 });
    await server.start();
    const port = Number(server.getServerConn().split(":").pop());
    const pool = new pg.Pool({ host: "127.0.0.1", port, user: "postgres", max: 4, connectionTimeoutMillis: 3000 });
    const log = await Promise.race([
      race(pool),
      new Promise<string[]>((r) => setTimeout(() => r(["TIMEOUT: second connection/transaction never progressed"]), 5000)),
    ]);
    console.log("[PGlite socket]", log.join(" → "));
    // Documents the limitation: PGlite is one Postgres session, so the second
    // transaction cannot start while the first is open and the race deadlocks.
    expect(log).toEqual(["TIMEOUT: second connection/transaction never progressed"]);
    pool.on("error", () => undefined);
    await server.stop().catch(() => undefined);
  });
});

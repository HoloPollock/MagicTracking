import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import pg from "pg";
import { sql } from "drizzle-orm";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { migrate as migratePg } from "drizzle-orm/node-postgres/migrator";
import { decks } from "../src/schema";

const migrationsFolder = new URL("../migrations", import.meta.url).pathname;

type Db = ReturnType<typeof drizzlePglite> | ReturnType<typeof drizzlePg>;
interface Backend {
  name: string;
  available: boolean;
  start: () => Promise<{ db: Db; stop: () => Promise<void> }>;
}

function pgCode(err: unknown): string | undefined {
  // drizzle wraps driver errors; the Postgres SQLSTATE is on the error or its cause.
  const e = err as { code?: string; cause?: { code?: string } };
  return e.code ?? e.cause?.code;
}

const backends: Backend[] = [
  {
    name: "PGlite in-process (drizzle-orm/pglite)",
    available: true,
    start: async () => {
      const client = new PGlite();
      const db = drizzlePglite(client);
      await migratePglite(db, { migrationsFolder });
      return { db, stop: () => client.close() };
    },
  },
  {
    name: "PGlite socket server + pg (drizzle-orm/node-postgres)",
    available: true,
    start: async () => {
      const client = new PGlite();
      const server = new PGLiteSocketServer({ db: client, port: 0, host: "127.0.0.1", maxConnections: 4 });
      await server.start();
      const port = Number(server.getServerConn().split(":").pop());
      const pool = new pg.Pool({ host: "127.0.0.1", port, user: "postgres", database: "postgres", max: 4 });
      const db = drizzlePg(pool);
      await migratePg(db, { migrationsFolder });
      return {
        db,
        stop: async () => {
          await pool.end();
          await server.stop();
          await client.close();
        },
      };
    },
  },
  {
    name: "local PostgreSQL 16 + pg (drizzle-orm/node-postgres)",
    available: Boolean(process.env.SPIKE_LOCAL_PG_URL),
    start: async () => {
      const pool = new pg.Pool({ connectionString: process.env.SPIKE_LOCAL_PG_URL, max: 4 });
      await pool.query("DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;");
      const db = drizzlePg(pool);
      await migratePg(db, { migrationsFolder });
      return { db, stop: () => pool.end() };
    },
  },
];

for (const backend of backends) {
  describe.skipIf(!backend.available)(backend.name, () => {
    let db: Db;
    let stop: () => Promise<void>;
    let startupMs = 0;

    beforeAll(async () => {
      const t0 = performance.now();
      ({ db, stop } = await backend.start());
      startupMs = performance.now() - t0;
    });
    afterAll(() => stop());

    it("applies the drizzle-kit migration", async () => {
      const r = await db.execute(sql`select indexname from pg_indexes where tablename = 'decks' order by indexname`);
      const names = (r as { rows: { indexname: string }[] }).rows.map((x) => x.indexname);
      expect(names).toEqual(["decks_pkey", "decks_team_name_uq"]);
      console.log(`[${backend.name}] startup + migrate: ${startupMs.toFixed(0)} ms`);
    });

    it("commits an interactive transaction", async () => {
      await db.transaction(async (tx) => {
        await tx.insert(decks).values({ teamId: 1, name: "Mono Red" });
      });
      expect(await db.select().from(decks)).toHaveLength(1);
    });

    it("rolls back an interactive transaction on error", async () => {
      await expect(
        db.transaction(async (tx) => {
          await tx.insert(decks).values({ teamId: 1, name: "Azorius Control" });
          const inside = await tx.select().from(decks);
          expect(inside).toHaveLength(2); // visible inside the transaction
          throw new Error("boom");
        }),
      ).rejects.toThrow("boom");
      expect(await db.select().from(decks)).toHaveLength(1);
    });

    it("surfaces a unique violation as a catchable error with SQLSTATE 23505", async () => {
      let caught: unknown;
      try {
        await db.insert(decks).values({ teamId: 1, name: "Mono Red" });
      } catch (err) {
        caught = err;
      }
      expect(pgCode(caught)).toBe("23505");
      // The connection is still usable afterwards.
      expect(await db.select().from(decks)).toHaveLength(1);
    });

    it("rolls back a transaction that hits a unique violation", async () => {
      await expect(
        db.transaction(async (tx) => {
          await tx.insert(decks).values({ teamId: 2, name: "Golgari" });
          await tx.insert(decks).values({ teamId: 1, name: "Mono Red" });
        }),
      ).rejects.toSatisfy((e: unknown) => pgCode(e) === "23505");
      expect(await db.select().from(decks)).toHaveLength(1);
    });
  });
}

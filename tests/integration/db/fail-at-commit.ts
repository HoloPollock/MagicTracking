import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'

/**
 * Runs `body` while any transaction that inserted a `table` row matching `when` fails at COMMIT.
 * By then every statement has run, so whatever is left was written outside that transaction.
 */
export async function failAtCommit(
  db: NodePgDatabase,
  table: 'match' | 'deck' | 'idempotency_record',
  when: string,
  body: () => Promise<void>,
) {
  const name = `fail_commit_${Math.random().toString(36).slice(2, 10)}`
  await db.execute(
    sql.raw(`
    CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'forced commit failure'; END $$;
    CREATE CONSTRAINT TRIGGER ${name} AFTER INSERT ON ${table} DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW WHEN (${when}) EXECUTE FUNCTION ${name}();`),
  )
  try {
    await body()
  } finally {
    await db.execute(sql.raw(`DROP FUNCTION ${name}() CASCADE`))
  }
}

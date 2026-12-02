# Local/test database spike (issue #4) — throwaway, never merge

`test/db.test.ts` runs the same checks against three backends: a drizzle-kit migration
(`migrations/`, unique index included), commit, rollback on error, unique violation as
SQLSTATE 23505, rollback after a violation. `test/concurrency.test.ts` races two
transactions on one unique key (the idempotent-create race).

```bash
cd spikes/db && bun install
# optional: throwaway local PostgreSQL 16 (binaries ship on the agent image), trust auth, no password
D=/var/tmp/spike-pg16; mkdir -p $D && chown postgres $D
su postgres -c "/usr/lib/postgresql/16/bin/initdb -D $D/data -A trust -U postgres && /usr/lib/postgresql/16/bin/pg_ctl -D $D/data -o '-p 55433 -k $D -c listen_addresses=127.0.0.1' -l $D/log -w start"
SPIKE_LOCAL_PG_URL=postgres://postgres@127.0.0.1:55433/postgres npx vitest run --silent=false
```

Results and recommendation are on issue #4.

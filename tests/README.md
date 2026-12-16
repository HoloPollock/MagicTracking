# Tests

Vitest is configured for `unit/**/*.test.ts` and `integration/**/*.test.ts`. The default environment is Node; browser/component DOM tooling can be added when actual component tests need it.

`bun run test:unit` runs Vitest over both folders and fails if no tests are found. `bun test` is Bun's separate test runner and is not the command for this suite.

## Integration tests and the test database

Vitest runs two projects: `unit` (`unit/**`) and `integration` (`integration/**`). Before the integration project runs, `integration/db/global-setup.ts` creates a template database for the run and applies `db/migrations/` to it with the drizzle migrator. Each test file gets its own copy of that template: import `databaseUrl` from `integration/db/test-database.ts`, so files never see each other's rows. Tests talk to it through `pg` and `drizzle-orm/node-postgres`, the same driver production uses. The run's teardown drops the template and every copy.

You need one of these. Neither needs a secret or a `.env` file:

1. **PostgreSQL server binaries installed locally** (for example `apt install postgresql` or Homebrew `postgresql@16`). The setup finds `initdb` and `pg_ctl` on `PATH` or in `/usr/lib/postgresql/<version>/bin`. It starts a temporary cluster with password-less local auth in a temp directory, on a free port on 127.0.0.1, and deletes it after the run. When the tests run as root (as in the agent sandbox), the cluster runs as the `postgres` user.
2. **`TEST_DATABASE_URL`** pointing at a throwaway local database, for example `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/magictracking_test bun run test:unit`. Tests create and drop their own tables there. Never point it at a shared or production database.

If neither is available, the run fails with a message naming both options; integration tests are never skipped.

## End-to-end tests

`bun run test:e2e` runs Playwright over `e2e/`. It builds the app, serves `.output/` on 127.0.0.1:4187 (`bun run start`), and runs every spec twice: `mobile` (390×844) and `desktop` (1280×800). Traces are off. To debug a failure, run that spec again with `bun run test:e2e --trace on tests/e2e/<file>`. Vitest never picks up `e2e/`.

Playwright needs a Chromium build that matches `@playwright/test`. Cloud agent sessions have one pre-installed. On another machine, run `bunx playwright install chromium` once. It always starts a fresh build and never reuses a running server. CI does not run e2e yet: the workflow is owner-maintained.

A third project, `mobile-safari`, runs every spec in Safari's engine (WebKit) on an iPhone profile 390 wide. It is included only when `CI` or `PW_WEBKIT=1` is set, because agent sessions have Chromium only and can't run it locally. The **Safari (WebKit)** workflow runs it on every PR that touches `src/`, `design/`, `tests/e2e/`, or the build config. When it fails, open the run's summary and download the `webkit-e2e-report` artifact: its `test-results/` folder has each failing test's error context and screenshot.

## Seed data (`bun run db:seed`)

`db/seed/` fills a dev or preview database with synthetic data (#102). It refuses to run unless `SEED_TARGET=dev` is set, the environment is not production, and the `DATABASE_URL` host is local or equals `SEED_DATABASE_HOST`. To try it against a local Postgres:

```bash
DATABASE_URL=postgres://postgres@127.0.0.1:5432/magictracking_dev bunx drizzle-kit migrate
SEED_TARGET=dev DATABASE_URL=postgres://postgres@127.0.0.1:5432/magictracking_dev bun run db:seed
```

The integration suite seeds its own throwaway database in `tests/integration/db/seed.test.ts` and checks it against `db/seed/expected-results.json`, the W–L–D, win% and Wilson bounds QA can compare with a preview's reports.

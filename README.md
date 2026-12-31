# MagicTracking

A team Magic: The Gathering match tracker. The app is live: players sign in, save decks, log matches, and read their own and their team's results. [The as-built architecture](./docs/p0/ARCHITECTURE.md) describes what exists, and [the operations runbook](./docs/ops/RUNBOOK.md) covers environments, deploys, and migrations.

## Stack and repository

- Vue 3, Vite, Vue Router, and TypeScript frontend.
- TypeScript backend on Nitro, deployed to Vercel with the frontend.
- Postgres (Neon in production) through Drizzle, and Google/Discord sign-in through Better Auth.
- One repository, root package manifest, and Bun lockfile. No workspace packages or monorepo task runner yet.

Read [the product design](./PRODUCT_DESIGN.md), [frontend architecture](./FRONTEND_ARCHITECTURE.md), and [backend architecture](./BACKEND_ARCHITECTURE.md) before adding features.

## Local setup

Use **Node 24.22.3 through NVM** and **Bun 1.4.4** for dependency installation and package scripts. `.nvmrc` and `.node-version` pin Node; `packageManager` in `package.json` pins Bun for CI. `bunfig.toml` makes newly added dependency versions exact. Node remains the runtime target for the Vite/TypeScript tools and the Vercel server; using Bun as the installer does not select Bun as the server runtime.

NVM and Bun are installed in `~/.nvm` and `~/.bun`, with initialization in `~/.zshrc`. Open a fresh terminal or load that file before setup:

```sh
nvm --version
nvm install
nvm use
bun install --frozen-lockfile
bun run check
```

What each command needs:

- **No environment variables or database:** `check` (and its parts), `format`, `build`, `dev`, and `start` (after a `build`). Without a database, `dev` and `start` serve the pages and `/api/v1/health`, but not sign-in or data.
- **PostgreSQL server binaries installed locally, or `TEST_DATABASE_URL`:** `test:unit`. It needs no `.env`. See [the tests README](./tests/README.md).
- **Chromium for Playwright:** `test:e2e`. It needs no database. See [the tests README](./tests/README.md#end-to-end-tests).

To sign in and save data locally, copy `.env.example` to `.env` and set `DATABASE_URL` (a local Postgres), `BETTER_AUTH_SECRET`, `AUTH_EMAIL_HMAC_KEY` (32 or more characters), and either a Google or Discord client or `AUTH_TEST_MODE=1`. Then:

- Apply the migrations with `bunx drizzle-kit migrate`. [Seed data](./tests/README.md#seed-data-bun-run-dbseed) is optional.
- Make `BETTER_AUTH_URL` match the address you open, or saving is refused with a 403. The example is set for `bun run dev` on its default port, 3000.
- With `AUTH_TEST_MODE=1`, sign in by running `await fetch('/api/auth/test-sign-in', { method: 'POST' })` in the browser console, then open `/teams/new`. The login page has no button for it.
- `bun run dev` reads `.env`. `bun run start` doesn't, so export the variables for it.

Keep secrets out of `VITE_` variables and source control.

## Commands

| Command                | Purpose                                                                           |
| ---------------------- | --------------------------------------------------------------------------------- |
| `bun run dev`          | Serve the SPA and `/api` from one Vite + Nitro dev server                         |
| `bun run build`        | Build the SPA and server into `.output/`                                          |
| `bun run start`        | Serve the built `.output/` locally (`PORT` sets the port)                         |
| `bun run check`        | Run type checking, linting, and formatting checks                                 |
| `bun run typecheck`    | Check frontend, server, and tooling types                                         |
| `bun run lint`         | Run ESLint                                                                        |
| `bun run format`       | Format workspace files                                                            |
| `bun run format:check` | Check formatting                                                                  |
| `bun run test:unit`    | Run Vitest unit and integration tests (the integration test builds the app first) |
| `bun run test:e2e`     | Build and serve the app, then run the Playwright suite (mobile and desktop)       |

Commit `bun.lock` when dependency versions change. Use `bun add --exact` or `bun add --dev --exact` to add dependencies, then run the checks. Use `bun install --frozen-lockfile` for reproducible installs; there is no npm lockfile to maintain in parallel. Do not use `bun test` for this project's Vitest suite; use the package script above.

GitHub Actions runs the same checks, unit and integration tests, and a build on every push and pull request (`.github/workflows/checks.yml`). [Workflows](./docs/p0/ARCHITECTURE.md#workflows) lists the others.

The package manifest overrides every `minimatch` to `11.0.31`. Without it, TypeScript ESLint and `@vue/test-utils` (through `js-beautify` and `editorconfig`) pull `minimatch@10.2.6`, which is affected by [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) and [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4), and no fixed 10.x exists. 11.0.25 is the first 11.x without [GHSA-p9q2-3w37-w9wr](https://github.com/advisories/GHSA-p9q2-3w37-w9wr), and the `glob` override below needs `^11.0.31`. Recheck it when upgrading those packages, and remove it once they accept a patched version.

Two more scoped overrides keep `bun audit` clean: `js-beautify` (via `@vue/test-utils`) gets `glob@15.0.20`, because its `^13` range has no fix for [GHSA-qxr8-q827-836c](https://github.com/advisories/GHSA-qxr8-q827-836c) and only 15.0.14 and later fix all of [GHSA-ph72-6qx5-m2gq](https://github.com/advisories/GHSA-ph72-6qx5-m2gq), [GHSA-c2rc-mfgr-7g6v](https://github.com/advisories/GHSA-c2rc-mfgr-7g6v), [GHSA-hp5p-9wvv-f553](https://github.com/advisories/GHSA-hp5p-9wvv-f553), and [GHSA-w4g8-mp59-hhc3](https://github.com/advisories/GHSA-w4g8-mp59-hhc3), and `@esbuild-kit/core-utils` (a transitive dependency of `drizzle-kit`) gets `esbuild@0.25.12` instead of 0.18.20 ([GHSA-67mh-4wv8-2f99](https://github.com/advisories/GHSA-67mh-4wv8-2f99)). Both are dev tooling; `drizzle-kit generate`/`check` and `js-beautify` were checked on the overridden versions. Remove them once those packages accept patched versions.

## Directory layout

```text
src/                     Frontend pages, components, router, composables, and adapters
server/                  API routes, services, auth, policies, and database access
shared/                  Public contracts and pure domain rules
db/                      SQL migrations and seed data
tests/                   Unit, integration, and end-to-end tests
design/                  Design system and mockups
docs/                    As-built architecture, runbook, privacy, and security
agents/                  How the agent team works
scripts/                 Agent and operations scripts
```

## Backend packaging

**Decision (2026-12-02, #3):** the owner chose the `nitro` 3 release candidate with its Vite plugin, [Vercel's documented Vite + Nitro path](https://vercel.com/docs/frameworks/full-stack/vite-with-nitro). It is pinned at `3.0.261103-rc` in `package.json`; API handlers live in `server/api/` and are served under `/api`. There must be no root `api/` folder: Vercel would build it as standalone functions alongside Nitro (#62).

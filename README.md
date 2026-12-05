# MagicTracking

A team Magic: The Gathering match tracker. This repository currently contains the agreed product design, architecture documents, directory boundaries, and development tooling. Application implementation has not started.

## Stack and repository

- Vue 3, Vite, Vue Router, and TypeScript frontend.
- TypeScript backend; Go is no longer under consideration.
- Planned Postgres through Neon's Vercel Marketplace integration, Drizzle, and Google/Discord authentication through Better Auth.
- One repository, root package manifest, and Bun lockfile. No workspace packages or monorepo task runner yet.

Read [the product design](./PRODUCT_DESIGN.md), [frontend architecture](./FRONTEND_ARCHITECTURE.md), and [backend architecture](./BACKEND_ARCHITECTURE.md) before adding features.

## Local setup

Use **Node 24.22.3 through NVM** and **Bun 1.4.4** for dependency installation and package scripts. `.nvmrc` and `.node-version` pin Node; `packageManager` in `package.json` pins Bun for CI. `bunfig.toml` makes newly added dependency versions exact. Node remains the runtime target for the Vite/TypeScript tools and future Vercel server; using Bun as the installer does not select Bun as the server runtime.

NVM and Bun are installed in `~/.nvm` and `~/.bun`, with initialization in `~/.zshrc`. Open a fresh terminal or load that file before setup:

```sh
nvm --version
nvm install
nvm use
bun install --frozen-lockfile
bun run check
```

No environment variables or database are required to run the scaffold checks. When backend work begins, copy `.env.example` to `.env` and populate the required values. The example is a list of future settings, not a working auth/database configuration. Keep secrets out of `VITE_` variables and source control.

## Commands available now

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

GitHub Actions is configured to run the same checks and unit-test command after this local repository is connected to GitHub. It has not been published or run remotely.

The package manifest overrides every `minimatch` to `11.0.10`. Without it, TypeScript ESLint's parser and `@vue/test-utils` (through `js-beautify`, `glob`, and `editorconfig`) pull `minimatch@10.2.6`, which is affected by [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) and [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4), and no fixed 10.x exists. Recheck it when upgrading those packages, and remove it once they accept a patched version. Workspace checks are run against the overridden dependency tree.

Two more scoped overrides keep `bun audit` clean: `js-beautify` (via `@vue/test-utils`) gets `glob@14.0.7`, because its `^13` range has no fix for [GHSA-qxr8-q827-836c](https://github.com/advisories/GHSA-qxr8-q827-836c), and `@esbuild-kit/core-utils` (a transitive dependency of `drizzle-kit`) gets `esbuild@0.25.12` instead of 0.18.20 ([GHSA-67mh-4wv8-2f99](https://github.com/advisories/GHSA-67mh-4wv8-2f99)). Both are dev tooling; `drizzle-kit generate`/`check` and `js-beautify` were checked on the overridden versions. Remove them once those packages accept patched versions.

## Directory layout

```text
src/                     Frontend pages, components, router, composables, and adapters
server/                  Future services, auth, policies, and database access
shared/                  Public contracts and pure domain rules
db/migrations/           Future versioned SQL migrations
tests/                   Future unit, integration, and end-to-end tests
```

Directories are reserved with README files or `.gitkeep` markers; they are not stub implementations. Only tooling configurations and ambient type declarations are present. There is no `index.html`, Vue app entry point, screen, API handler, auth integration, schema, or test implementation yet. Consequently, dev/build/deploy scripts are intentionally deferred until the first runnable slice; no non-working app build is advertised by this scaffold.

## Backend integration checkpoint

On November 15, 2026, npm resolved the `nitro` package's latest tag to the prerelease `3.0.261103-rc`, while the stable `nitropack` line was `2.13.6`. The [documented Vite + Nitro plugin](https://vercel.com/docs/frameworks/full-stack/vite-with-nitro) uses the former package. The runtime dependency is therefore not installed in this tooling-only workspace.

At the first implementation slice, verify stable runtime availability and the chosen packaging together with same-origin cookies, API precedence, SPA deep links, Vercel build output, and transactional Postgres access. Choose the concrete backend packaging then rather than silently committing this scaffold to a release candidate. TypeScript remains the selected backend language.

**Decision (2026-12-02, #3):** the owner chose the `nitro` 3 release candidate with its Vite plugin, Vercel's documented Vite + Nitro path. It is pinned at `3.0.261103-rc` in `package.json`; API handlers live in `server/api/` and are served under `/api`. There must be no root `api/` folder: Vercel would build it as standalone functions alongside Nitro (#62).

The first application slice should establish the app shell and server integration, then authentication/membership, saved decks, one idempotent match save, and a personal summary. Add meaningful tests alongside those behaviors. Cloud provisioning and deployment come after the local integration is reviewable.

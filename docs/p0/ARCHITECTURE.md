# P0 as-built architecture

What P0 actually shipped, as of go-live on 2026-12-12 (#306). The plans are [BACKEND_ARCHITECTURE.md](../../BACKEND_ARCHITECTURE.md) and [FRONTEND_ARCHITECTURE.md](../../FRONTEND_ARCHITECTURE.md). Where the build differs from them, each section says so, and the differences are collected under [Proposed updates to the design docs](#proposed-updates-to-the-design-docs) for the owner to decide. Agents don't edit the design docs for this (ROADMAP M10). Everything up to the P0.5 part is a snapshot at go-live, with a few later corrections. [P0.5](#p05) at the end records what changed after it, with its own list of proposed updates (ROADMAP M14).

## Overview

**Stack.** One repository, one Vercel project, one origin.

- Browser: a Vue 3 + Vite single-page app (`src/`, `index.html`).
- API: TypeScript Nitro routes in `server/api/`, served under `/api`. Nitro is the `nitro` 3 release candidate (`3.0.261103-rc`), wired in through its Vite plugin in `vite.config.ts` (#32). One `vite build` emits the SPA and the server.
- Data: Postgres (Neon in production) through Drizzle ORM on node-postgres (`pg`).
- Auth: Better Auth with Google and Discord OAuth and database-backed sessions.
- Contracts: Zod schemas in `shared/contracts/` and pure rules in `shared/domain/`, imported by both the SPA and the server.
- Tooling: Bun installs and runs scripts; the runtime target is Node 24 (`package.json` `engines`).

**Request path.**

```text
browser (SPA, same origin)
  → Vercel (headers and schedules in vercel.json; Firewall rate limits)
  → Nitro function
      /api/**     server/utils/request-id-middleware.ts   request ID, failure/slow logging
      /api/v1/**  server/utils/same-origin-middleware.ts  mutations must come from the app origin
      route handler in server/api/              thin: parse, call one service, return
        → server/utils/viewer.ts                session → active membership (server/policies/membership.ts)
        → server/utils/validate.ts              Zod body/query validation (shared/contracts)
        → server/services/*                     authorization + transaction + domain rules (shared/domain)
        → server/db/client.ts                   one pg.Pool per instance → Postgres
  ← JSON response, or the error envelope from server/utils/error-handler.ts
```

**Lanes.** Frontend owns `src/`, the e2e tests, and frontend unit tests. Backend owns `server/`, `db/`, `shared/`, and the backend unit and integration tests. Ops owns `vercel.json`, `docs/ops/`, and `scripts/ops/`. Design owns `design/`. See [agents/README.md §6](../../agents/README.md#6-files-branches-and-pull-requests).

## Frontend

A Vue 3 + Vite + Vue Router + TypeScript single-page app, as [FRONTEND_ARCHITECTURE.md](../../FRONTEND_ARCHITECTURE.md) planned. It has no SSR, no query-cache library, and no global store: state lives in Vue refs and composables. Entry: `src/main.ts` loads the Zod config, the stylesheets, and `src/App.vue`, then installs the router (`src/router/index.ts`) and its session guards (`src/router/guards.ts`). `src/App.vue` picks the frame: a loading or "Try again" screen until the bootstrap settles, a bare `<main>` for public pages, and `src/components/AppShell.vue` (mobile tab bar plus "More" sheet, desktop sidebar) for member pages.

### Routes

Every route in `src/router/index.ts`. **Guard:** _public_ routes have `meta.bare` and skip the session check. _Member_ routes wait for the bootstrap (`GET /api/v1/bootstrap`): signed out goes to `/login?next=<path>`, no active membership goes to `/access-required`, and a failed load shows "Try again". There is no admin route guard. `/admin/archetypes` is a member route whose page shows its tools only when the bootstrap's `capabilities.canManageArchetypes` is true; the server refuses non-admins either way. Only the logger and login route components are in the main bundle; every other page is a lazy chunk.

| Path                | Name               | Guard                                                                                               | View                                |
| ------------------- | ------------------ | --------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `/`                 | `logger`           | member                                                                                              | `src/pages/LoggerPage.vue` (eager)  |
| `/login`            | `login`            | public; once the session has loaded, a member is sent to `next` or `/` (a cold load shows the page) | `src/pages/LoginPage.vue` (eager)   |
| `/join`             | `join`             | public; the invite token is the fragment (`/join#<token>`)                                          | `src/pages/JoinPage.vue`            |
| `/join/:legacy(.*)` | none               | public; redirects to `/join`, dropping the old path token                                           | none (redirect)                     |
| `/access-required`  | `access-required`  | public                                                                                              | `src/pages/AccessRequiredPage.vue`  |
| `/privacy`          | `privacy`          | public                                                                                              | `src/pages/PrivacyPage.vue`         |
| `/results`          | `results`          | member                                                                                              | `src/pages/ResultsPage.vue`         |
| `/matches/:id`      | `match`            | member                                                                                              | `src/pages/MatchPage.vue`           |
| `/decks`            | `decks`            | member                                                                                              | `src/pages/DecksPage.vue`           |
| `/team`             | `team`             | member                                                                                              | `src/pages/TeamPage.vue`            |
| `/admin/archetypes` | `admin-archetypes` | member; admin tools follow `canManageArchetypes`                                                    | `src/pages/AdminArchetypesPage.vue` |
| `/:pathMatch(.*)*`  | `not-found`        | member (not bare, so signed-out visitors go to sign-in)                                             | `src/pages/NotFoundPage.vue`        |

`safeNextPath` in `src/router/guards.ts` accepts only a local `next` path (no `//`, `/\`, or control characters). After every navigation the document title becomes `<meta.title> · MagicTracking`, or plain `MagicTracking` when the route has no title.

### State

- **Session** (`src/composables/useSession.ts`): one module-level `status` (`loading`, `ready`, `unauthenticated`, `no-access`, `failed`) and the bootstrap response. Concurrent callers share one bootstrap request, with a 15-second timeout. A generation counter discards a bootstrap that answers after private state was cleared. `refreshSession` re-reads it after the viewer's own role changes; `updateName` swaps the renamed viewer in.
- **Clearing private data:** modules holding private data register a reset with `onClearPrivateState` (archetype catalogs, the remembered deck's local copy, the welcome notice). `clearPrivateState` runs them all on sign-out, on any request that returns `unauthenticated` or `access_removed` (through `setAuthFailureHandler` in `src/lib/api.ts`, installed by the guards), and before redirecting.
- **Logger draft** (`src/composables/useMatchDraft.ts`): page-scoped, one per logger or edit page. It holds deck, opponent (archetype, Unknown, or none), games or match-only, the draw confirmation, and the note, with a pending lock that ignores edits while a save runs. A `crypto.randomUUID()` submission ID is kept for a retry of the same payload and replaced when the payload changes. Previews use `shared/domain`. Field errors from the client and the server map to the same copy in `src/composables/useMatchForm.ts`.
- **Remembered deck** (`src/composables/useRememberedDeck.ts`): the server preference from the bootstrap, else a `localStorage` copy keyed by membership ID, reconciled against the viewer's active decks. If that deck is archived or gone, the logger asks; it never substitutes another. `PATCH /me/preferences` is fire-and-forget and never blocks a save.
- **Catalogs** (`src/composables/useArchetypes.ts`): one archetype list per format, kept for the visit. It is seeded from the bootstrap's catalog, shares concurrent loads, adds an inline-created archetype in place, and is dropped with `forgetCatalog` after an admin rename or merge.
- **Page data:** each page's composable owns its data and refetches after every write: `useDecks`, `useTeam`, `useArchetypeAdmin`, `useMatch`, and `useReport`/`useRecentMatches` in `useResults`. Nothing is cached across pages, so returning to a view refreshes it. In these page composables, superseded requests are aborted with an `AbortController`.
- **URL state:** results filters (`parseFilters`/`filtersToQuery` in `src/composables/useResults.ts`, each value checked on its own against the shared contract, with bad values dropped and named) and the admin page's format (`?format=`).
- **Feature flags** (`src/composables/useFlag.ts`): read from the bootstrap. Off until it loads and after sign-out. Cosmetic only (#298).
- **Browser storage:** `localStorage` only through `src/lib/storage.ts` (remembered-deck IDs). `sessionStorage` in `src/lib/auth.ts` holds the last provider pressed and the display name of the team being joined, for this tab only, never the invite token. The invite itself rides through OAuth in a signed HTTP-only cookie set by the server (see Server). No tokens are stored in the browser; the session is an HTTP-only cookie.

### Components

Pages compose feature components and composables:

- **Shell and auth:** `src/components/AppShell.vue` (navigation; the Archetypes link shows only with `canManageArchetypes`), `src/components/AuthLayout.vue`, `src/components/ProviderButtons.vue` (Google and Discord), `src/components/AlertBox.vue`, `src/components/FieldError.vue`, and `src/components/NameField.vue` with `src/components/NameSheet.vue` (choose or change "Your name").
- **Logger** (`src/components/logger/`): `src/components/logger/DeckPicker.vue`, `src/components/logger/OpponentPicker.vue` (filter, inline create, Unknown), `src/components/logger/GameEditor.vue` (ordered games or match-only, draw confirmation), and `src/components/logger/NoteField.vue` (collapsed by default). `src/pages/LoggerPage.vue` adds the save area and an unsaved-draft prompt on leaving (router guard plus `beforeunload`).
- **Match** (`src/components/match/MatchEditForm.vue`): edit mode for `/matches/:id`, reusing the logger's controls, with the record version for conflict detection and the same leave prompt.
- **Results** (`src/components/results/`): `src/components/results/ResultsSummary.vue` (record, win %, Wilson interval, or a placeholder when no match is decisive), `src/components/results/RecordTable.vue` (deck, matchup, and player tables), `src/components/results/RecentMatches.vue`, and `src/components/results/FiltersSheet.vue`.
- **Decks** (`src/components/decks/DeckSheet.vue`): create, edit, archive, and delete sheet, with checks from `src/composables/useDeckForm.ts`.
- **Shared CSS:** `src/assets/base.css`, `src/assets/match.css` (game chips and outcome styles shared by the logger and match page, #211), and `src/assets/sheet.css` (native-dialog sheets, #235). `src/components/results/results-table.css` is shared by the two results tables but loaded scoped by each. Everything else is scoped CSS on `design/tokens.css` and `design/components.css`.
- **Small helpers** (`src/lib/`): `src/lib/errorText.ts` (fixed error copy, so people never see raw codes), `src/lib/results.ts` (rate rounding, counts, result words and icons, so a result never relies on colour alone), `src/lib/radio.ts` (arrow keys in radio groups), `src/lib/memberName.ts`, and `src/lib/clipboard.ts`.

### API adapters

- **`apiRequest`** (`src/lib/api.ts`): the one typed wrapper for `/api/v1`. Same-origin JSON, a Zod schema for every success body, `AbortSignal` support (an abort rejects with the abort, never an `ApiError`), and an optional timeout that ends as `network_error`. Failures become `ApiError` with the contract's `code`, `requestId`, and `fieldErrors`, plus the client-only codes `network_error` and `bad_response`. A non-API `401` page counts as `unauthenticated`. Any `unauthenticated` or `access_removed` answer calls the auth-failure handler.
- **`authClient`** (`src/lib/auth.ts`): `signIn(provider, callbackURL)` posts to Better Auth's `/api/auth/sign-in/social` and follows the returned URL; `signOut()` posts to `/api/auth/sign-out`. It is a plain `fetch` object, so tests stub it (#74).
- **`src/lib/zod-config.ts`:** turns Zod's JIT off so the strict production CSP sees no `new Function` probe. `src/lib/api.ts` also imports it, so it loads ahead of the contracts in the shared chunk (#240).
- **Contracts:** request and response types and schemas come from `shared/contracts/`, and result rules come from `shared/domain/`. ESLint stops `src/` importing `server/`.

### Test map

From QA's map on #319. ENTRY / SAVE / PERM / RES are `tests/e2e/acceptance-logger-entry|logger-save|permissions|results.spec.ts`. All four run the built app with `/api/v1` stubbed through `tests/e2e/logger-stub.ts` and parsed with the shared contracts, because previews have no real sign-in (#147). They prove the client side; server enforcement is in `tests/integration/services/`. Every spec runs in the `mobile`, `desktop`, and `mobile-safari` projects (`playwright.config.ts`), but none asserts anything viewport-specific. Frontend unit tests live in `tests/unit/frontend/`.

| #   | §10 bullet                                                 | e2e test(s) that assert it                                                                                                                                                     | Gap                                                                                                                                                                                                                                                                               |
| --- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Lands on logger with remembered deck                       | ENTRY "a member lands on the logger with the remembered deck already selected"                                                                                                 | Remembered deck comes from the stubbed bootstrap; server side in `bootstrap.test.ts`. Real sign-in only on staging (#147). **`deep-link.spec.ts` does not cover this** (its tests are nested routes, sign-in return path, Try again, JSON 404; it uses `rememberedDeckId: null`). |
| 2   | Routine entry: opponent, result, save; no typing           | ENTRY "…saves with taps only (opponent, results, Save) and no note"; "the routine entry also completes with the keyboard only"                                                 | None for the client.                                                                                                                                                                                                                                                              |
| 3   | Deck restricts opponents to its format                     | ENTRY "choosing a deck limits opponent suggestions to its format"                                                                                                              | Lists come from the stub; server: `bootstrap.test.ts` ("limits the catalog to the remembered deck's format"), `archetypes.test.ts`.                                                                                                                                               |
| 4   | Unknown and inline create keep the match                   | ENTRY "Unknown saves as the opponent…"; "creating a missing archetype inline keeps the deck and results…"; PERM "member: can still create a missing archetype from the logger" | Client only; server: `archetypes.test.ts`, `matches.test.ts` (Unknown opponent).                                                                                                                                                                                                  |
| 5   | Save clears, keeps deck, confirms; failure keeps entry     | SAVE "a save clears the match, keeps the deck, and confirms success"; "a failed save (503 / network) keeps the entry, and the retry reuses its idempotency key"                | Failure covered for 503 and network only, not a 4xx/validation error. Server idempotency: `matches.test.ts` "idempotency".                                                                                                                                                        |
| 6   | Games and match-only; tied games need draw confirmation    | SAVE "ordered games save in order, and match-only saves with no games"; "tied game wins need the draw confirmed before anything is sent"                                       | Match-only tried with Win only; draw confirmation with W,L only. Domain: `tests/unit/shared/domain/match-result.test.ts`.                                                                                                                                                         |
| 7   | Draws extend past three; no game after two wins; 1–0 valid | SAVE "a drawn game lets the sequence run past three games"; "no game can be added after two game wins" (W,W and L,D,L); "a 1–0 score saves without a draw prompt"              | All clauses asserted. Server rejection in `matches.test.ts`.                                                                                                                                                                                                                      |
| 8   | Notes optional and collapsed                               | ENTRY "notes start collapsed, and the P0 logger has no season…"; routine test sends no `note`                                                                                  | None.                                                                                                                                                                                                                                                                             |
| 9   | Teammates read; owners edit and delete                     | PERM "a teammate's match is read-only; their own has edit and delete"; "teammates' decks are visible read-only…"; "reads the team's decks and roster"                          | Asserts hidden controls only; no forbidden edit/delete attempted. Server: `match-list.test.ts`/`matches.test.ts` (403 for all but reporter, admins included), `decks.test.ts`.                                                                                                    |
| 10  | Archetypes, invites, roles follow permissions              | PERM archetype rename/merge (member, sharer, admin); invite and role tests for member, team sharer, admin                                                                      | Visibility of controls only. Server: `archetype-admin.test.ts`, `invites.test.ts`, `members.test.ts`.                                                                                                                                                                             |
| 11  | Archived decks and removed members keep history            | RES "an archived deck and a removed member keep their historical results"                                                                                                      | Renders stubbed rows; Recent matches not asserted (stub returns none). Server: `reports.test.ts`, `members.test.ts`.                                                                                                                                                              |
| 12  | Win % excludes draws, sample sizes, no decisive matches    | RES "My results: win % excludes draws and shows total and decisive sample sizes"; "no decisive matches: no win % and no interval (never 0%)…"                                  | No-decisive case tested for My view only, not Team or rows. Maths: `record-summary.test.ts`, `reports.test.ts`.                                                                                                                                                                   |
| 13  | Wilson 95% intervals on player/team summaries              | RES "My / Team results summary shows the 95% Wilson interval from the API"; "deck and matchup rows show no interval; the team player comparison does"                          | Renders server numbers only. Maths: `tests/unit/shared/domain/record-summary.test.ts`.                                                                                                                                                                                            |
| 14  | Team totals are player reports; may count twice            | RES "Team results says totals are player reports and a teammate match can count twice"                                                                                         | None.                                                                                                                                                                                                                                                                             |
| 15  | No extra P0 logging fields                                 | ENTRY "…P0 logger has no season, platform, context, play/draw or date control"                                                                                                 | Matches those names only; no assertion about a per-game breakdown field.                                                                                                                                                                                                          |

Outside §10: `tests/e2e/csp.spec.ts` (no CSP violation on public, signed-in, and lazy pages), `tests/e2e/deep-link.spec.ts` (nested-route reload, sign-in return path, "Try again", JSON 404), `tests/e2e/join-fragment.spec.ts` (the token never reaches a URL or `Referer`; join and rename), `tests/e2e/privacy.spec.ts`, `tests/e2e/sign-in.spec.ts`, and `tests/e2e/flags.spec.ts`.

### Known limits

- **`shortcut:` / `ponytail:` comments** (`git grep -nE 'shortcut:|ponytail:' -- src tests/e2e`):
  - `src/composables/useRememberedDeck.ts:37`: the preferences call accepts any 2xx with `z.unknown()` because the response schema wasn't in the contracts (#94). `shared/contracts/bootstrap.ts` now documents a `204` with no body, so the comment is stale but the behaviour is right.
  - `src/pages/ResultsPage.vue:126`: an active player filter shows as "One player" rather than the player's name until the player comparison loads names (#160 part 2).
- **Large pages.** `src/pages/TeamPage.vue`, `src/pages/AdminArchetypesPage.vue`, and `src/pages/DecksPage.vue`, the three largest frontend files, keep their sheets and view logic in the page. There is no team folder under `src/components/`. Data and rules sit in their composables, but they are the first candidates to split if they grow.
- **No sign-in in e2e** outside staging (#147), so the acceptance specs stub the API (see Test map).
- **`/access-required`** doesn't show mockup 17's "Signed in with <provider>" line, because `GET /teams` doesn't return the provider (no ticket yet).
- **`sessionStorage` is not behind `src/lib/storage.ts`.** It is used directly in `src/lib/auth.ts`, which is itself the auth adapter and tolerates blocked storage.
- **One team per session.** The client shows the bootstrap's single membership; there is no team switcher (see Server, Known limits).
- **Refresh, not realtime.** Another member's change appears when a page is revisited or reloaded.

### Proposed updates to the design docs (frontend)

For the owner to decide. Each item is a place where FRONTEND_ARCHITECTURE.md no longer matches what shipped.

1. **§3 Pages: routes not in the table.** Add `/privacy`, the public privacy page linked from sign-in (#315); the `/join/:legacy` redirect that drops old path-form tokens (#212); and the catch-all not-found page (#18), which is member-guarded. Also note there is no admin route guard (see Routes).
2. **§7 Better Auth's Vue client.** The SPA doesn't use Better Auth's Vue client. `src/lib/auth.ts` calls Better Auth's sign-in and sign-out endpoints with plain `fetch`, so tests stub one object and no client auth package ships (#74). Proposed: describe the endpoint adapter.
3. **§8 Styling: five global stylesheets, not three.** `src/main.ts` also imports `src/assets/match.css` (game chips and outcomes shared by the logger and match page, #211) and `src/assets/sheet.css` (native-dialog sheets, #235). Proposed: allow a frontend-owned shared stylesheet in `src/assets/` for styles two features share, alongside the design-owned `design/components.css`.
4. **§8 Source organization.** The planned team components folder doesn't exist (the team and admin pages hold their own sheets), and `src/components/match/` was added for the match edit form (#224). `src/components/` also holds top-level shared components, and `src/lib/` holds small shared helpers (see Components) beyond the planned fetch wrapper and auth client, including `src/lib/storage.ts` for `localStorage` and `src/lib/zod-config.ts` for the CSP (#240).
5. **§5 and §7 remembered-deck key.** The local copy is keyed by membership ID, which is per user and team, as "keyed by user/team" intends (#118). Proposed: name the key.

## Platform

How P0 runs on Vercel and Neon at go-live. The operational detail (commands, checks, rehearsals) lives in [`docs/ops/RUNBOOK.md`](../ops/RUNBOOK.md); this section records what was built and where it differs from [BACKEND_ARCHITECTURE.md §10](../../BACKEND_ARCHITECTURE.md#10-deployment-environments-and-operation).

### Environments

One Vercel project (`magictracking`) on the Goodbyte team builds every branch from GitHub (#16). Functions run in `pdx1`, next to the Neon store (#63). The build is `bun install --frozen-lockfile` then `bun run build`, with the `nitro` framework preset emitting Build Output API v3. `vercel.json` adds security headers and a strict CSP with no `'unsafe-*'` to every response (#238); `vite.config.ts` adds `cache-control: private, no-store` on `/api/**`.

| Environment | Deploys from                                  | Database                       | Protection                      |
| ----------- | --------------------------------------------- | ------------------------------ | ------------------------------- |
| Production  | `main` → `https://mtgmatchtracking.net`       | Neon default branch, real data | Public on the production domain |
| Staging     | Custom environment `staging`, every `main`    | Neon `dev`, synthetic (#147)   | Vercel Authentication           |
| Preview     | Every other branch, one deployment per commit | Neon `dev`, shared (#44)       | Vercel Authentication           |
| Development | Local `bun run dev`                           | Local / embedded Postgres (#4) | n/a                             |

Staging exists for OAuth: it has its own Google and Discord clients and the only fixed callback URL outside production. Previews have no OAuth clients and no `BETTER_AUTH_URL`, so nobody can sign in on a preview. Variable names and scopes, URLs, and why: [runbook → Environments](../ops/RUNBOOK.md#environments).

**Differs from §10.** §10 asks for isolated preview databases or branches. Previews and staging share one synthetic `dev` branch instead, and none of them branches from production (#44). That keeps production data out of every non-production environment, which is the point of §10, without a branch per PR.

### Database and backups

Neon comes from the Vercel Marketplace store, on the paid, usage-billed **Launch** plan since December 2026 (#324). The integration is connected to Production only. Ops set the staging and Preview `DATABASE_URL`s to the pooled `dev` connection string, piped from the Neon CLI and never shown (#44, #147). The app reads only `DATABASE_URL` (`server/db/client.ts`). Migrations get their own direct connection inside the workflow (below). Wiring and TLS: [runbook → Database wiring](../ops/RUNBOOK.md#database-wiring).

- **Restore window:** 7 days of point-in-time history, approved by the owner on #233. A restore is a new branch from a timestamp. Restoring production needs the owner. [Runbook → Backups and restore](../ops/RUNBOOK.md#backups-and-restore).
- **Rehearsed** on `dev` on 2026-12-05 and 2026-12-08 (#233). It proved the branch is created inside the window and refused outside it, with no schema difference.
- **Synthetic data:** every `dev` migration run ends by applying the idempotent seed (#103).
- **Stray branches:** `scripts/ops/prune-preview-branches.sh` deletes leftover `preview/*` branches whose Git branch is gone, and never touches `main`.
- **Rollback** of the app never restores data. Migrations stay additive so the previous build works on the newer schema: [runbook → Rollback](../ops/RUNBOOK.md#rollback).

### Workflows

Every file in `.github/workflows/` (owner-only files) and every schedule in `vercel.json`. The four database workflows share `concurrency: db-migrations`, so only one runs at a time. Each resolves its connection string from the Neon API inside the job and masks it.

| Workflow                                 | Trigger                                                                     | Purpose                                                                                                                                                                                        |
| ---------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.github/workflows/checks.yml`           | Every push and pull request                                                 | `bun install --frozen-lockfile`, `bun run check`, `bun run test:unit`                                                                                                                          |
| `.github/workflows/rules.yml`            | Pull request events (including labels), push to `main`                      | Team rules: lane paths, one `status:*` label, required PR sections (`scripts/agents/pr-rules.sh`)                                                                                              |
| `.github/workflows/webkit.yml`           | Pull requests touching UI paths; manual                                     | Safari (WebKit) e2e and mockup screenshots                                                                                                                                                     |
| `.github/workflows/qa-ready-relay.yml`   | Pull request `labeled` / `ready_for_review`                                 | Passes when a ready PR has `status:in-review`; no secrets                                                                                                                                      |
| `.github/workflows/qa-dispatch.yml`      | `workflow_run` of QA ready relay                                            | Starts the QA routine once through its API trigger (`routines` environment)                                                                                                                    |
| `.github/workflows/migrate.yml`          | Push to `main` changing `db/migrations/**` (→ `dev`); manual (`dev`/`main`) | `drizzle-kit migrate` over the direct connection, evidence summary, seed on `dev` only. `main` needs `migrate production` typed and the `production` environment (#101, #103)                  |
| `.github/workflows/neon-integration.yml` | Manual, `main` only                                                         | Migrations and integration tests on a throwaway branch of `dev`, which it always deletes (#132)                                                                                                |
| `.github/workflows/bootstrap-admin.yml`  | Manual (`dev`/`main`)                                                       | First admin. `main` needs `bootstrap production` typed and the `production` environment (#398)                                                                                                 |
| `.github/workflows/set-flag.yml`         | Manual                                                                      | Turn a feature flag on or off, or prune retired flags, on `dev` only (#285)                                                                                                                    |
| `.github/workflows/erase-member.yml`     | Manual (`rehearsal`/`production`)                                           | Owner-run account deletion with a typed confirmation and before/after counts; rehearsal uses a throwaway seeded branch (#327)                                                                  |
| `vercel.json` schedule `purge-expired`   | Daily 10:17 UTC (Vercel Schedules)                                          | `GET /api/v1/cron/purge-expired` with `CRON_SECRET`: deletes expired retry records, sessions, sign-ins, and invites (#266). State per environment: [runbook](../ops/RUNBOOK.md#scheduled-jobs) |

Release step for migrations, and how to read a run: [runbook → Migration release step](../ops/RUNBOOK.md#migration-release-step). First admin: [runbook → First admin bootstrap](../ops/RUNBOOK.md#first-admin-bootstrap).

### Firewall and rate limits

Rate limits are three Vercel Firewall custom rules, counted per client IP in a fixed 60-second window, answering `429` (#233, #305):

- `RL auth`: `POST /api/auth/*`, 20 per window.
- `RL invite and join`: `POST /api/v1/invites/preview` and `POST /api/v1/join`, 20 per window.
- `RL writes`: `POST`/`PATCH`/`DELETE` on `/api/v1/*`, 300 per window.

They match only path and method, so they apply in every environment, and the `429` was proven on production at go-live. The rules live in the Vercel project, not in the repository. [Runbook → Rate limits](../ops/RUNBOOK.md#rate-limits).

**Differs from §10.** §10 allows "a separate rate-limit store only if the selected deployment controls need it". None was needed: the limits are the Firewall's, with no app-level counter (top-level proposal 8 below).

### Observability

The app logs one JSON line per API request that fails (5xx) or takes at least 1000 ms. Each line has the request ID, method, path, status, duration, and the error and Postgres codes, and never bodies, headers, query strings, or messages (#244). Every `/api/**` response carries `x-request-id`. Ops reads errors and slow routes through the Vercel connector. Vercel keeps runtime logs for up to 30 days: the team's Observability Plus stays on by the owner's decision (#512). Web Analytics, Speed Insights, and log drains are all off (#91, #265). [Runbook → Observability](../ops/RUNBOOK.md#observability).

**Differs from §10.** §10 lists "route timings" and "save/report failure rates". Only slow (≥ 1000 ms) and failed requests are logged, so fast successful requests leave no line. Per-route latency comes from the Vercel dashboard, and failure rates from grouped runtime errors, not from app metrics (#244, #250).

### Known limits

- **`shortcut:` / `ponytail:` comments:** none. `git grep -nE 'shortcut:|ponytail:' -- vercel.json .vercelignore docs/ops scripts/ops` returns nothing on `main`, and `.vercelignore` doesn't exist.
- **The production `purge-expired` schedule is inactive.** It was disabled before go-live with owner approval (#233), and re-enabling it was missed in the go-live steps. Waiting on the owner: #406.
- **Firewall limits can't fire on staging or previews.** Vercel Authentication answers before the Firewall, so only requests that already passed it are counted (#305).
- **Restore proven for schema only.** The rehearsals compared schemas with `neon diff`. Agent sandboxes can't reach Neon's database hosts, so restored rows haven't been compared.
- **`.github/workflows/set-flag.yml` targets `dev` only.** A production flag change first needs an owner edit to the workflow (#381).
- **Unused variables:** `DATABASE_URL_UNPOOLED` everywhere (#402), and the integration-owned `VITE_NEON_AUTH_URL`, which no code reads and which the integration recreates on each sync.
- **Settings outside the repository:** the ignored build step for `claude/security-audit-runs` is a project setting (#237). Deployment protection, Firewall rules, and schedule state per environment also live only in Vercel and are recorded in the runbook.
- **Runbook drift:** the runbook still describes the production purge schedule and the production first-admin step in future tense (Ops to fix after #406).

### Proposed updates to the design docs (platform)

For the owner to decide, numbered after the list below. The overall packaging and the Firewall-only rate limiting are already items 1 and 8 there.

9. **§10 preview databases.** Say previews and staging share one synthetic `dev` branch, with no branch per PR and none from production (#44), instead of "isolated databases/branches".
10. **§10 staging.** Record staging as a Vercel custom environment on `magictracking-staging.vercel.app`, with its own OAuth clients and the `dev` database (#147).
11. **§10 migrations.** Name the release step: the `Migrate database` GitHub workflow, automatic on `dev`, manual on production with a typed confirmation and the `production` environment, serialized with every other database workflow (#101).
12. **§10 recovery.** Record the Neon Launch plan with a 7-day restore window and rehearsals on `dev` (#233, #324).
13. **§10 observability.** Say failed and slow requests are logged, kept by Vercel for up to 30 days (Observability Plus, the owner's decision on #512), with no analytics or drains (#244, #265), instead of route timings and failure-rate metrics.
14. **§10 scheduled work and headers.** Add the daily `purge-expired` schedule (#266) and the `vercel.json` security headers and CSP (#238), which §10 doesn't mention.

## Server

### API

Every route file under `server/api/` (`git ls-files server/api`, 35 files). Paths under `/api/v1` unless they start with `/api/`.

**Who may call:** _anyone_ needs no session. _Signed in_ needs a session but no membership. _Member_ means signed in with an active membership, resolved from the database on every request by `resolveMembership` (`server/policies/membership.ts`), usually through `requireViewer` (`server/utils/viewer.ts`); otherwise `401 unauthenticated` or `403 access_removed`. _Owner_ means the member who reported the match or owns the deck; admin status grants no write access to another player's rows. Every `/api/v1` request other than GET, HEAD, and OPTIONS must also pass the same-origin check.

| Method | Path                       | Who may call                                                                          | File                                          |
| ------ | -------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------- |
| any    | `/api/**` (no other match) | anyone; answers a JSON `404 not_found`, never `index.html`                            | `server/api/[...].ts`                         |
| any    | `/api/auth/**`             | anyone; only sign-in/social, callback/:provider, get-session, sign-out; else JSON 404 | `server/api/auth/[...].ts`                    |
| POST   | `/api/auth/test-sign-in`   | test mode only, else 404                                                              | `server/api/auth/test-sign-in.post.ts`        |
| GET    | `/archetypes`              | member (`view=admin` needs admin)                                                     | `server/api/v1/archetypes.get.ts`             |
| POST   | `/archetypes`              | member                                                                                | `server/api/v1/archetypes.post.ts`            |
| PATCH  | `/archetypes/:id`          | admin                                                                                 | `server/api/v1/archetypes/[id].patch.ts`      |
| POST   | `/archetypes/:id/merge`    | admin                                                                                 | `server/api/v1/archetypes/[id]/merge.post.ts` |
| GET    | `/bootstrap`               | member                                                                                | `server/api/v1/bootstrap.get.ts`              |
| GET    | `/cron/purge-expired`      | Vercel schedule (`Authorization: Bearer CRON_SECRET`)                                 | `server/api/v1/cron/purge-expired.get.ts`     |
| GET    | `/decks`                   | member                                                                                | `server/api/v1/decks.get.ts`                  |
| POST   | `/decks`                   | member (creates their own deck)                                                       | `server/api/v1/decks.post.ts`                 |
| DELETE | `/decks/:id`               | owner                                                                                 | `server/api/v1/decks/[id].delete.ts`          |
| PATCH  | `/decks/:id`               | owner                                                                                 | `server/api/v1/decks/[id].patch.ts`           |
| GET    | `/health`                  | anyone                                                                                | `server/api/v1/health.get.ts`                 |
| GET    | `/health/db`               | anyone                                                                                | `server/api/v1/health/db.get.ts`              |
| GET    | `/invites`                 | team sharer or admin                                                                  | `server/api/v1/invites.get.ts`                |
| POST   | `/invites`                 | team sharer or admin                                                                  | `server/api/v1/invites.post.ts`               |
| DELETE | `/invites/:id`             | admin, or the team sharer who created it                                              | `server/api/v1/invites/[id].delete.ts`        |
| POST   | `/invites/preview`         | anyone                                                                                | `server/api/v1/invites/preview.post.ts`       |
| POST   | `/join`                    | signed in                                                                             | `server/api/v1/join.post.ts`                  |
| GET    | `/matches`                 | member                                                                                | `server/api/v1/matches.get.ts`                |
| POST   | `/matches`                 | member, with their own deck                                                           | `server/api/v1/matches.post.ts`               |
| DELETE | `/matches/:id`             | owner                                                                                 | `server/api/v1/matches/[id].delete.ts`        |
| GET    | `/matches/:id`             | member                                                                                | `server/api/v1/matches/[id].get.ts`           |
| PATCH  | `/matches/:id`             | owner                                                                                 | `server/api/v1/matches/[id].patch.ts`         |
| PATCH  | `/me/name`                 | member (self)                                                                         | `server/api/v1/me/name.patch.ts`              |
| PATCH  | `/me/preferences`          | member (self)                                                                         | `server/api/v1/me/preferences.patch.ts`       |
| PATCH  | `/members/:id`             | admin; the last active admin can't be demoted or removed                              | `server/api/v1/members/[id].patch.ts`         |
| GET    | `/members`                 | member (roster, former members included)                                              | `server/api/v1/members/index.get.ts`          |
| GET    | `/reports/matchups`        | member                                                                                | `server/api/v1/reports/matchups.get.ts`       |
| GET    | `/reports/players`         | member                                                                                | `server/api/v1/reports/players.get.ts`        |
| GET    | `/reports/summary`         | member                                                                                | `server/api/v1/reports/summary.get.ts`        |
| GET    | `/sign-in-error`           | anyone; redirects to `/login?error=<code>`                                            | `server/api/v1/sign-in-error.get.ts`          |
| GET    | `/test-flag`               | test mode only, then a member with the `example` flag on; else 404                    | `server/api/v1/test-flag.get.ts`              |

_Test mode_ is `isTestModeEnabled` in `server/auth/auth.ts`: `AUTH_TEST_MODE=1`, `NODE_ENV` not `production`, and no `VERCEL_ENV`, so it can't turn on in any Vercel deployment.

**How the code is laid out.** Handlers stay thin and call one function in `server/services/` (`access`, `archetypes`, `bootstrap`, `decks`, `flags`, `idempotency`, `invites`, `match-list`, `matches`, `members`, `purge`, `reports`). Services own the transaction and the authorization; capability rules are pure functions in `server/policies/permissions.ts`. Pure rules shared with the SPA are in `shared/domain/`: `shared/domain/match-result.ts` (PRODUCT_DESIGN §6 result validation), `shared/domain/record-summary.ts` (W/L/D, win rate, two-sided 95% Wilson with z = 1.959963984540054, null with no decisive matches), `shared/domain/archetype-name.ts` (normalization), and `shared/domain/resolve-flags.ts`. The common reporting query is `server/db/queries/filtered-matches.ts`; the match list uses a keyset cursor. Path IDs are validated once by the shared UUID schema in `shared/contracts/common.ts` (#194).

**Middleware and config** (all in `vite.config.ts`; there is no `server/middleware/` or `server/plugins/`): the request-ID middleware on `/api/**`, the same-origin middleware on `/api/v1/**`, then the team-path membership check on `/api/v1/teams/**` (#476), `server/utils/error-handler.ts` as the error handler, and `cache-control: private, no-store` on every `/api/**` response.

**Idempotent create.** `POST /matches` takes an idempotency key. The `idempotency_record` row (actor, operation, key, request hash, response) commits in the same transaction as the match. An identical retry returns the stored response; the same key with a different body is `409 idempotency_conflict`. Records older than 24 hours are purged daily. `POST /decks` takes an optional key with the same rules (#575), except that its record stores only the deck ID and a retry returns the deck as it is now. Both use `server/services/idempotency.ts`.

**Feature flags** (#260, #290, #294). Names are declared only in `shared/flags.ts` (today only `example`, used by tests). `server/services/flags.ts` resolves them for `/bootstrap` and gives `requireFlag`, which answers the same 404 as an unknown route. Operators flip them with `server/cli/set-flag.run.ts`.

### Data model and migrations

Schema: the five files in `server/db/schema/`. Every foreign key is `ON DELETE RESTRICT` unless listed otherwise.

| Table                | File                          | Notes                                                                                                                                                                          |
| -------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `user`               | `server/db/schema/auth.ts`    | Better Auth. Email is a keyed hash or a placeholder (see Auth); `CHECK` image is null                                                                                          |
| `session`            | `server/db/schema/auth.ts`    | Better Auth. `CHECK` IP address and user agent are null; cascades from `user`                                                                                                  |
| `account`            | `server/db/schema/auth.ts`    | Better Auth. Unique (provider, provider account ID); `CHECK` password and all tokens are null; cascades from `user`                                                            |
| `verification`       | `server/db/schema/auth.ts`    | Better Auth OAuth state                                                                                                                                                        |
| `team`               | `server/db/schema/team.ts`    | The one team; name 1–60 characters                                                                                                                                             |
| `membership`         | `server/db/schema/team.ts`    | Player identity. Role `member` / `team_sharer` / `admin`; status `active` / `removed` with `removed_at`; display name 1–40; `user_id` nullable, `ON DELETE SET NULL` (erasure) |
| `format`             | `server/db/schema/team.ts`    | Keys `modern`, `standard`, `pioneer`, seeded in `0000`                                                                                                                         |
| `invite`             | `server/db/schema/team.ts`    | SHA-256 token hash only; `expires_at` null = never; `revoked_at`; composite FK to the creator's membership in the same team                                                    |
| `archetype`          | `server/db/schema/catalog.ts` | Unique (team, format, normalized name); `canonical_id` is a composite self-FK in the same team and format; name ≤ 60                                                           |
| `deck`               | `server/db/schema/catalog.ts` | Owner membership, format, current archetype; `archived_at`; `version` ≥ 1; name ≤ 80                                                                                           |
| `member_preference`  | `server/db/schema/catalog.ts` | Last selected deck, `ON DELETE SET NULL`                                                                                                                                       |
| `match`              | `server/db/schema/matches.ts` | Snapshots format and own archetype; opponent known iff an archetype is set; entry mode; outcome W/L/D; note ≤ 1000; `version` ≥ 1; composite FKs keep team and format          |
| `game`               | `server/db/schema/matches.ts` | PK (match, ordinal); cascades from `match`                                                                                                                                     |
| `idempotency_record` | `server/db/schema/matches.ts` | Unique (actor membership, operation, key); request hash; response JSON                                                                                                         |
| `feature_flag`       | `server/db/schema/flags.ts`   | Scope `global` / `team` / `membership` with exactly the matching target set; unique (key, team, membership) `NULLS NOT DISTINCT`; cascades from team and membership            |

Indexes on `match`: team + logged-at, reporter + logged-at, and deck.

Migrations, in `db/migrations/meta/_journal.json` order, generated by drizzle-kit (`drizzle.config.ts`) and reviewed:

1. `db/migrations/0000_identity_team.sql`: auth tables, team, membership, invite, format seed (#60).
2. `db/migrations/0001_play_schema.sql`: archetype, deck, match, game, idempotency record, member preference (#96).
3. `db/migrations/0002_auth_minimal_data.sql`: `CHECK`s that keep image, IP, user agent, password, and tokens empty (#105, #79).
4. `db/migrations/0003_match_deck_index.sql`: index on `match.deck_id` (#125).
5. `db/migrations/0004_erase_member_identity.sql`: `membership.user_id` nullable, FK becomes `SET NULL` (#273).
6. `db/migrations/0005_length_checks.sql`: length `CHECK`s on names and notes (#280).
7. `db/migrations/0006_feature_flag.sql`: `feature_flag` table (#294).

**Connection.** `server/db/client.ts` opens one `pg.Pool` per function instance (max 5, 10 s connect timeout, #412) from `DATABASE_URL`, Neon's pooled string in production. `server/db/tls.ts` upgrades `sslmode=require|prefer|verify-ca` to `verify-full` (#388). `server/db/health.ts` backs `/health/db`, which reports the last applied migration (#117).

**Running migrations.** Never from a build or a request. The `.github/workflows/migrate.yml` workflow runs `drizzle-kit migrate`: on a push to `main` that touches `db/migrations/**` it migrates and seeds the dev database; a manual run with a typed confirmation migrates production. `db/seed/` holds the idempotent synthetic seed (`bun run db:seed`, #106).

**Tests.** `vitest.config.ts` has a `unit` and an `integration` project. `tests/integration/db/global-setup.ts` starts a throwaway local Postgres cluster (or uses `TEST_DATABASE_URL`) and applies the migrations; integration tests never skip. CI also runs them against a Neon pooled URL (`.github/workflows/neon-integration.yml`).

### Auth

- **Config:** `server/auth/auth.ts` (`createAuth`), loaded lazily by `server/auth/index.ts`. Google and Discord only, each enabled when its client ID and secret are set. Email/password sign-in and account linking are disabled. Sessions last 7 days (refreshed daily) in HTTP-only, `SameSite=Lax`, `Secure` cookies, under base path `/api/auth`. OAuth errors redirect through `/api/v1/sign-in-error`, which maps them to stable codes (`server/auth/sign-in-error.ts`, #109).
- **Minimal login data** (#79): `server/auth/login-data.ts` stores the name `Player` and no image. A provider-verified email is stored as `HMAC-SHA256(AUTH_EMAIL_HMAC_KEY, normalized email)@hash.invalid`, so a different-provider sign-in with the same email is refused; otherwise `<provider>-<subject>@users.invalid`. Database hooks blank tokens, password, IP, and user agent, and migration `0002` enforces it. The identity key is (provider, provider account ID).
- **Membership:** `server/policies/membership.ts` reads the active membership on every request; a removed member gets `access_removed` at once. Role checks are pure functions in `server/policies/permissions.ts`.
- **Invites:** `server/services/invites.ts` makes a 32-byte random token, stores only its SHA-256, and returns the link once. Expiry is 7 days or never. Admins see and revoke every link; team sharers see and revoke their own. A sharer's links stop working when they lose that role.
- **Join:** `POST /invites/preview` checks a token before sign-in and sets the `mt_join` cookie (`server/utils/join-state.ts`): invite ID, issue time, and an HMAC, HTTP-only, path `/api/v1/join`, no token inside. After OAuth, `POST /join` (`redeemInvite` in `server/services/access.ts`) revalidates the invite in one transaction and creates a `member` with the display name the invitee typed (#217, #234, #252). Existing members keep their role; removed members are not reactivated by a link, and an admin restores them with `PATCH /members/:id` (#201).
- **Operator CLIs** (`server/cli/`, each with a `*.run.ts` entry and an owner-run workflow): `first-admin` creates the first admin for a provider identity that has signed in once, under a table lock, and refuses if any membership exists (#112). `erase-member` deletes a member's sign-in identity, renames their memberships to a removed "Former member", revokes their links, keeps their matches and decks, and refuses to remove the last admin (#273). `set-flag` (#294).
- **Purge:** `server/services/purge.ts` deletes idempotency records older than 24 hours, expired sessions and verifications, and invites expired or revoked over 30 days ago (#274). The Vercel schedule in `vercel.json` calls `/cron/purge-expired` daily at 10:17 UTC; `server/utils/cron-auth.ts` checks the bearer secret (503 if unset, 401 if wrong). It logs one JSON line of counts (#299).

### Errors and logging

- **Envelope:** `{ "error": { "code", "message", "requestId", "fieldErrors"? } }`, defined in `shared/contracts/errors.ts`. Codes: `unauthenticated` 401, `access_removed` 403, `forbidden` 403, `not_found` 404, `validation_failed` 422, `invalid_result` 422, `stale_edit` 409, `idempotency_conflict` 409, `in_use` 409, `rate_limited` 429, `unavailable` 503, `internal` 500.
- **Translation:** `server/utils/errors.ts` (`AppError`, `toErrorResponse`) returns only messages written for users (#292). Anything else, database errors included, becomes `internal` with a fixed message. `server/utils/error-handler.ts` adds `x-request-id` and `cache-control: private, no-store`.
- **Validation:** `server/utils/validate.ts` reads JSON bodies (JSON content type, 16 KB cap, streamed) and queries through the `shared/contracts` Zod schemas. A field error names the path and the rule, never the submitted value.
- **Request ID:** `server/utils/request-id.ts` makes a random 22-character ID; `server/utils/request-id-middleware.ts` sets it on the response. The middleware rethrows every error as a handled `HTTPError`, because h3 prints unhandled errors in full, and Drizzle error messages include query parameters such as notes (#244).
- **Logging** (#245, #179): one JSON line only for responses ≥ 500 or slower than 1 s: request ID, method, path without query, status, duration, error name and code, and the Postgres SQLSTATE. Never bodies, headers, query strings, error messages, cookies, tokens, invite values, emails, or notes. The Better Auth logger prints only its message.
- **Same origin:** `server/utils/same-origin.ts` requires `Origin` to match the origin of `BETTER_AUTH_URL`, or `Sec-Fetch-Site: same-origin` when there is no `Origin`, and fails closed when `BETTER_AUTH_URL` is unset (#129). Better Auth checks its own routes.

### Security posture

From the Security Auditor's summary for main `335f48a` ([#107 comment](https://github.com/HoloPollock/MagicTracking/issues/107#issuecomment-7671337417), 2026-12-13), posted on #107 because its grants allow comments only on `from:security` issues.

- **Threat model:** one team per deployment. Lower-trust principals: anonymous visitors, signed-in people without a membership, removed members, and ordinary members acting on other members' data. Boundaries: sign-in to membership (invite redemption), membership to role (admin/sharer), member to their own matches and decks, and team data to the public internet. Operators (the owner through workflows, Ops through Vercel and Neon) are trusted.
- **Audits:** run 1 (2026-12-05) and the pre-launch run 2 (2026-12-09) had 0 confirmed findings; daily diff reviews through `335f48a` found nothing. A confirmed finding goes to a private draft advisory plus a short public issue (#394).
- **Server controls:** active membership read from the database on every request; team-scoped queries with IDs validated inside the team; owner-only writes under row locks; same-origin check on mutations that fails closed; hashed invite tokens and an HMAC-signed HTTP-only join cookie (600 s); minimal login data enforced by `CHECK` constraints (#79); generic `internal` errors and scrubbed logs; private, no-store API responses; Postgres TLS `verify-full` (#388); test routes impossible on Vercel; the cron secret fails closed and is compared with `timingSafeEqual`.
- **CI and operator controls:** every workflow that holds the Neon key runs in a GitHub environment limited to `main` (owner-verified 2026-12-08). Production targets also need a typed confirmation (`migrate`, `bootstrap-admin`, #398). The QA dispatch path needs push access and no longer uses `pull_request_target` (#390). Security headers and CSP are in `vercel.json`.
- **Resolved at go-live:** Production `BETTER_AUTH_URL` is set to the final domain (#233).
- **Accepted risks:** (1) outsider interactions are limited to collaborators; the limit lapses within 6 months and the question reopens then. (2) The `migrate`, `set-flag`, and `bootstrap-admin` workflows have no in-file `main` guard and rely on the environment branch policy (optional owner hardening, #107). (3) Rate limiting is only at the Vercel Firewall (per IP, 60 s windows; [runbook](../ops/RUNBOOK.md#rate-limits)), with no app-level limit. (4) Migrations use the raw `DATABASE_URL` without the `verify-full` upgrade; that traffic runs from GitHub runners to Neon, so this is hardening only.
- **Open questions:** none blocking; watch items are in the body of #107.

### Known limits

- **`shortcut:` / `ponytail:` comments:** none. `git grep -nE 'shortcut:|ponytail:' -- server shared db` returns nothing on `main`.
- **Migrations connect with the raw `DATABASE_URL`.** `drizzle.config.ts:8` doesn't apply the `verify-full` upgrade that `server/db/tls.ts` gives the app pool (raised by QA on #388; no ticket yet). `DATABASE_URL_UNPOOLED` in `.env.example` is read by no code (the runbook says so since #403).
- **No app-level rate limiting.** The `rate_limited` code is reserved in `shared/contracts/errors.ts` but nothing in `server/` returns it; limits rely on the Vercel Firewall, which on protected staging and preview deployments only counts requests that already passed Vercel Authentication (runbook).
- **One team per deployment.** `resolveMembership` takes the caller's oldest active membership; there is no team switching.
- **QA follow-ups from #294, untracked:** exit-code tests for `server/cli/set-flag.run.ts`, and an untested test-mode guard on `/test-flag`.
- **Stale READMEs:** `db/README.md` and `server/README.md` still describe the pre-implementation state (no ticket yet).

## Proposed updates to the design docs

For the owner to decide. Each item is a place where BACKEND_ARCHITECTURE.md no longer matches what shipped.

1. **Status line and §1 packaging.** The header says nothing is implemented, and §1 leaves packaging open. P0 shipped on the `nitro` 3 release candidate through its Vite plugin (#32), with routes in `server/api/` because a root `api/` folder gets built twice by Vercel (#62, #65). Proposed: mark the doc as describing the implemented P0 and record the packaging choice.
2. **§8 API: routes not in the outline.** Add `POST /invites/preview` and `GET /sign-in-error` (#109, #128; `GET /access` was removed in #482); `GET /health` and `GET /health/db` (#32, #117); `GET /cron/purge-expired` (#274); and the test-mode-only `POST /api/auth/test-sign-in` (#105) and `GET /test-flag` (#294). Also note the JSON 404 catch-all and that `/api/auth/**` allows only four paths.
3. **§8 errors: the code list.** List the twelve shipped codes and statuses from `shared/contracts/errors.ts` (#19), including `in_use`, `rate_limited`, and `unavailable`, which §8 doesn't name.
4. **§6 invite redemption step 2.** The "short-lived server-managed join state" is a signed HTTP-only cookie holding the invite ID, not a server-side row (`server/utils/join-state.ts`, #210, #217).
5. **§6 removed members.** §6 calls "removed members aren't reactivated by a link; an admin restores them" a policy to confirm. It shipped that way (#201). Proposed: record it as decided.
6. **§4 connections.** The app uses one pooled `DATABASE_URL` with TLS forced to `verify-full` (#388); migrations run from the `.github/workflows/migrate.yml` workflow with a connection string from the Neon CLI, and no code reads `DATABASE_URL_UNPOOLED`. Proposed: describe this instead of the open "separate migration connection as appropriate".
7. **§5 data model: purge and flags.** Add the purge of expired sessions, verifications, and old invites (#274) next to the 24-hour idempotency purge in §7, and add `feature_flag` to the §5 table (§11 already describes flags).
8. **§10 abuse controls.** Rate limits are Vercel Firewall rules, not an app store or code (runbook, #233, #305).

## P0.5

What P0.5 added or changed after go-live. Where it differs from the go-live text above, this part is the current one.

### P0.5 server

As of 2026-12-25. The decisions and their reasons are in [SEASONS.md](../seasons/SEASONS.md) and [MULTI_TEAM.md](../teams/MULTI_TEAM.md); this section says where they live in the code.

**Routes.** `git ls-files server/api` lists 42 files. The go-live routes for archetypes, bootstrap, decks, invites, matches, me, members, and reports moved from `/api/v1/…` to `/api/v1/teams/:teamId/…`, and their files from `server/api/v1/` to `server/api/v1/teams/[teamId]/` (#448). The old paths are gone (#468). Everything else in the go-live table stayed where it was, `POST /invites/preview` and `POST /join` included. `GET /access` is gone too (#482): `GET /teams` replaced it, and its `removedFrom` names the team of someone who was removed from, or left, their last one. New routes, relative to `/api/v1`:

| Method | Path                         | Who may call                                                                      | File                                                  |
| ------ | ---------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------- |
| GET    | `/teams`                     | signed in                                                                         | `server/api/v1/teams.get.ts`                          |
| POST   | `/teams`                     | signed in, up to three created teams they still belong to                         | `server/api/v1/teams.post.ts`                         |
| DELETE | `/teams/:teamId/me`          | member (self); the last admin can't leave while the team has other active members | `server/api/v1/teams/[teamId]/me.delete.ts`           |
| GET    | `/teams/:teamId/seasons`     | member; `seasons` flag                                                            | `server/api/v1/teams/[teamId]/seasons.get.ts`         |
| POST   | `/teams/:teamId/seasons`     | admin; `seasons` flag                                                             | `server/api/v1/teams/[teamId]/seasons.post.ts`        |
| PATCH  | `/teams/:teamId/seasons/:id` | admin; `seasons` flag                                                             | `server/api/v1/teams/[teamId]/seasons/[id].patch.ts`  |
| DELETE | `/teams/:teamId/seasons/:id` | admin; `seasons` flag                                                             | `server/api/v1/teams/[teamId]/seasons/[id].delete.ts` |
| PUT    | `/teams/:teamId/time-zone`   | admin; `seasons` flag                                                             | `server/api/v1/teams/[teamId]/time-zone.put.ts`       |

**Tables and migrations.** One new table, `season` (`server/db/schema/seasons.ts`). The other changes add columns, keys, and indexes to existing tables:

1. `db/migrations/0007_match_opponent_member.sql`: `match.opponent_member_id`, nullable, with a composite key to a membership in the same team (#419).
2. `db/migrations/0008_team_multi_groundwork.sql`: `team.created_by_user_id` and `team.emptied_at`, and `member_preference.team_id`, so a remembered deck can't point into another team. A trigger fills that last column from the membership. Edited by hand after drizzle-kit generated it (#447).
3. `db/migrations/0009_seasons.sql`: the `season` table and `team.time_zone` (#640).
4. `db/migrations/0010_match_details.sql`: `match.platform`, `match.play_context`, and `match.play_draw`, all nullable, with no default or backfill (#549).

**Multiple teams** (#431).

- `server/utils/team-path-middleware.ts` resolves the caller's membership in the team in the path before any team route runs, and `requireViewer` (`server/utils/viewer.ts`) hands it to the route. `POST /matches` reads it again inside its transaction. The server never picks a team, so the go-live lines about one team per deployment and the oldest active membership no longer hold. A team the caller was never in gets the same 404 as one that doesn't exist; one they were removed from or left is `403 access_removed`.
- `server/services/teams.ts` lists, creates, and leaves teams. A fourth created team is refused with `409 team_limit_reached`.
- When the last active member leaves, or an operator erases them (`server/cli/erase-member.ts`), `team.emptied_at` is set. The daily purge (`server/services/purge.ts`) deletes the team and everything in it 30 days later, at most 20 teams a run.
- `POST /join` also returns the `teamId` when the caller is, or becomes, a member, so one person can join a second team (`server/services/access.ts`).

**Teammate matches** (#411, #419).

- A match can name the teammate it was against (`opponentMember`). `server/services/matches.ts` accepts only an active member of the same team other than the reporter; an edit may also keep the one already stored after they were removed. The rule about naming yourself is in `shared/domain/teammate-opponent.ts`.
- The team view of the summary, matchups, and players reports leaves these matches out and returns how many as `excludedTeammateGames`. `includeTeammateGames=true` counts them. The My view and the match list always include them (`server/services/reports.ts`, `server/services/match-list.ts`).

**Match details** (#548, #549; `matchDetails` flag).

- The allowed values are in `shared/contracts/common.ts`: `PLATFORMS`, `PLAY_CONTEXTS`, and `PLAY_DRAW` (who started game one). `null` means not recorded; nothing is guessed.
- On an edit, an omitted detail keeps its stored value and `null` clears it. An omitted note or teammate is cleared, as before.
- With the flag off, a create or edit that sends a detail is a 404 and saves nothing. On a create, `null` counts as not sent; on an edit it doesn't. Reads return stored details whatever the flag says.

**Retrying a create after an edit** (#437). If a match was edited after it was saved, repeating its create request returns the match as it is now, not the first response (`server/services/matches.ts`).

**Seasons and the team's timezone** (#546, #640, #647, #680; `seasons` flag).

- `server/services/seasons.ts` holds the reads and writes. Create, edit, and delete lock the team row first, so two admins can't save overlapping seasons. The overlap rule is in `shared/domain/season-overlap.ts`.
- A season's real last day is worked out on every read (`server/db/queries/season-last-day.ts`) and never stored. No match points to a season.
- `team.time_zone` is null until an admin chooses one, and a season can't be added before that. Only names in the database's `pg_timezone_names` are accepted.

**Report filters** (#638, #648). `season`, `platform`, and `context` join the shared filters in `shared/contracts/reports.ts`. All three are applied in `server/db/queries/filtered-matches.ts`, so the summary, matchups, players, and match list agree. `not_set` selects matches with no recorded platform or context. The flag check is there too: with the flag off, a request that sends the filter is a 404.

**Feature flags.** `shared/flags.ts` declares `example` (tests only), `matchDetails`, and `seasons`, all off unless a stored row turns them on. `multiTeam` guarded the team routes during their rollout and is retired (#635). `GET /teams` returns the global flag values to every caller, so someone with no team can read them. `server/cli/set-flag.run.ts --prune` deletes rows for flags that are no longer declared.

**Tests.** `tests/integration/services/` has `teams.test.ts`, `seasons.test.ts`, `report-filters.test.ts`, and `reports-teammates.test.ts`. `tests/integration/server.test.ts` calls every team route on the built server, signed out, from another team, and after removal.

#### Differences from BACKEND_ARCHITECTURE.md

BACKEND_ARCHITECTURE.md was updated along with most of this work. These differences are left:

| Section | It says                                                                                                   | What shipped, and why                                                                                                                                                                             |
| ------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| §5      | The Match row lists no teammate                                                                           | `match.opponent_member_id` names the teammate, so reports can leave out games inside the team (#411, #419)                                                                                        |
| §5      | Constraints cover "valid role/result/mode values"                                                         | The platform, context, and play/draw values are checked only by the request contract. A database `CHECK` would have held the release for a manual review (#549, #670)                             |
| §6      | `erase-member` refuses to remove a team's last active admin, and the last admin is protected from removal | When that admin is the only active member, they can leave or be erased, and the empty team is deleted 30 days later. Otherwise they could never leave a team they made (#444)                     |
| §7      | A create request has a deck, opponent, entry mode, note, and result                                       | It can also name a teammate, who must be an active member other than the reporter (#419), and the three match details (#549)                                                                      |
| §7      | An identical retry returns the original response                                                          | True until the match is edited. After that it returns the current match, because the stored response would mix the old result with the edited note and teammate (#437)                            |
| §8      | The outline has no `DELETE /me`, and its error list has no team limit                                     | Leaving a team frees one of the three slots, as the owner asked (#444). The refusal at the limit is its own code, `team_limit_reached`                                                            |
| §9      | "Team reports remain player-reported totals"; teammate matches aren't mentioned as left out               | The team view leaves out matches against a teammate by default, as PRODUCT_DESIGN §8 says (#411). It doesn't link or deduplicate the two players' reports, so with the switch on both still count |
| §11     | Platform, context, and play/draw are "later"                                                              | Shipped as nullable fields behind `matchDetails` (#548, #549)                                                                                                                                     |
| §11     | `/bootstrap` returns the flags                                                                            | `GET /teams` also returns the global values, for someone with no team (#458, MULTI_TEAM.md decision 7)                                                                                            |
| §11     | `requireFlag` guards a flagged route                                                                      | It also guards single fields and filters on routes that have no flag: match details on create and edit, and the three report filters (#549, #638, #648)                                           |

#### Known limits

- **Creating a team or a season has no idempotency key.** If the answer to `POST /teams` is lost and the person tries again, the page first looks for the new team in `GET /teams` and opens it (#709). They still get two teams, both counting toward their three, if the first request is still saving at that moment, the list didn't load when the page opened, or they reload the page or change the name before trying again. A repeated `POST /seasons` can't make a second season: its first day is already taken, so it gets `season_overlap`.
- **Three teams is a limit at one time, not in total.** Someone can leave a team and create another, and can hold more than three if an admin restores them to one they made. MULTI_TEAM.md accepts this.
- **The season filter can't use an index.** It turns each match's time into a local date. SEASONS.md accepts this at a team's size; revisit it if a measured report is slow.
- **Season dates depend on the database's timezone data.** A future clock change that a country cancels can move which day a match near midnight falls on once that data is updated (#680).
- **A teammate match logged by both players is two matches.** With `includeTeammateGames=true`, both count.
- **An emptied team can't be restored from the app.** During the 30 days an operator would have to do it by hand (MULTI_TEAM.md, decision 5a).
- **`shortcut:` / `ponytail:` comments:** none in `server`, `shared`, or `db`.

#### Proposed updates to the design docs (P0.5 server)

For the owner to decide. These bring BACKEND_ARCHITECTURE.md in line with the table above.

1. **§5 Match row:** add the optional teammate opponent.
2. **§5 constraints:** say that the match detail values are checked by the contract, not the database. The alternative is a `CHECK` on each column, in a migration the owner approves.
3. **§6:** say that a team's only active member may leave or be erased even as its last admin, and that the empty team is then deleted after 30 days.
4. **§7:** add the teammate and the match details to the create request, and say that a retry after an edit returns the current match.
5. **§8:** add `DELETE /me` to the outline and `team_limit_reached` to the errors.
6. **§9:** say that the team view leaves out teammate matches by default, and name `includeTeammateGames`.
7. **§11:** mark platform, context, and play/draw as shipped behind `matchDetails`. Say that a flag can guard a field or a filter as well as a route, and that `GET /teams` returns the global values.

### P0.5 frontend

As of 2026-12-25. The design decisions are in [MULTI_TEAM.md](../teams/MULTI_TEAM.md) §2 and §8, [SEASONS.md](../seasons/SEASONS.md), and the mockups. This section says where they live in the code and which go-live lines they replace.

**Routes** (`src/router/index.ts`). Every member page moved under its team, `/t/:teamId/…` (#450). The page names and files stayed the same.

| Path                          | Name               | Guard                                                                                                                  | View                                 |
| ----------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `/t/:teamId`                  | `logger`           | member of that team                                                                                                    | `src/pages/LoggerPage.vue` (eager)   |
| `/t/:teamId/results`          | `results`          | member of that team                                                                                                    | `src/pages/ResultsPage.vue`          |
| `/t/:teamId/matches/:id`      | `match`            | member of that team                                                                                                    | `src/pages/MatchPage.vue`            |
| `/t/:teamId/decks`            | `decks`            | member of that team                                                                                                    | `src/pages/DecksPage.vue`            |
| `/t/:teamId/team`             | `team`             | member of that team                                                                                                    | `src/pages/TeamPage.vue`             |
| `/t/:teamId/seasons`          | `seasons`          | member of that team; "Page not found" with the `seasons` flag off                                                      | `src/pages/SeasonsPage.vue` (new)    |
| `/t/:teamId/admin/archetypes` | `admin-archetypes` | member of that team; the tools follow `canManageArchetypes`                                                            | `src/pages/AdminArchetypesPage.vue`  |
| `/t/:teamId/:pathMatch(.*)*`  | `team-not-found`   | member of that team                                                                                                    | `src/pages/NotFoundPage.vue`         |
| `/teams/new`                  | `create-team`      | public route; the page sends signed-out visitors to sign-in                                                            | `src/pages/CreateTeamPage.vue` (new) |
| `/` and the old member paths  | none               | redirect to the same page in the last team used on this device if the viewer is still in it, else in their oldest team | none (redirect)                      |
| `/:pathMatch(.*)*`            | `not-found`        | public now, so signed-out visitors see it too                                                                          | `src/pages/NotFoundPage.vue`         |

- `beforeEach` handles the redirect: it reads `GET /teams`, and with no team goes to `/access-required`. `beforeResolve` loads the team's bootstrap, after the pages' own leave prompts, so keeping a draft switches nothing.
- A route with `meta.flag` shows "Page not found" at its own address while that flag is off.
- A team the viewer isn't in, or was removed from, shows `src/pages/TeamUnavailablePage.vue` in place of the page, with links to their other teams.

**Teams** (#431, #450, #456, #457).

- `useSession` (`src/composables/useSession.ts`) holds one team's bootstrap at a time. Loading another team's drops the old one and runs every reset registered with `onClearTeamState`. `onClearPrivateState` is for what survives a switch, such as the remembered deck of each membership. Both run on sign-out, on a lost session, and after joining a team.
- The team in a request comes from the current route, through `teamPath` (`src/lib/api.ts`). Only the bootstrap is asked for by the session's own team. A team switch waits for writes in flight (`writesSettled`), and the switcher button is disabled while there are any.
- `src/App.vue` keys the page by team, so nothing on screen survives a switch. With a match started, `src/pages/LoggerPage.vue` first waits for a save in flight, then asks whether to discard the match or keep logging.
- `src/components/TeamSwitcher.vue` lists the teams. `src/pages/TeamPage.vue` has "Leave team". `src/composables/useWelcome.ts` holds the one-time messages after joining, creating, or leaving a team. `src/pages/AccessRequiredPage.vue` now offers "Create a team", and names the team someone was removed from (#457, #478).

**Teammate opponents** (#421, #422, #432). `src/components/logger/TeammatePicker.vue` is used by the logger and the match edit form, with the roster from `useTeammates` in `src/composables/useTeam.ts`. Match details and Recent matches name the teammate. The team view of Results has the "Include games between teammates" switch, kept in the URL as `includeTeammateGames`. It isn't one of the shared filters, because the match list ignores it.

**Match details** (#550, #551, #678, #705; `matchDetails` flag).

- `src/components/logger/MatchDetailsField.vue` is the closed "Add details (optional)" section, used by the logger and the edit form. `useMatchDraft` holds the values and leaves unset ones out of a new match.
- `src/composables/useLastDetails.ts` keeps the last platform and play context in `localStorage`, per membership, for 12 hours after a save. Play or draw is never kept.
- If the flag goes off while a form is open, a save that sends a detail answers 404. The draft then reads the bootstrap again, says the details were dropped, and keeps the rest of the entry.

**Results filters** (#639, #650). `season`, `platform`, and `context` come from the shared contract, so `parseFilters` and `filtersToQuery` (`src/composables/useResults.ts`) needed no change for them. `src/pages/ResultsPage.vue` removes the ones whose flag is off before parsing. Choosing a format in `src/components/results/FiltersSheet.vue` also selects its running season. A link to a deleted season shows no numbers and offers "Show all seasons".

**Seasons** (#649, #679; `seasons` flag).

- `src/composables/useSeasons.ts` loads the list and does every write, then loads the list again. The Seasons page and the Results filter each have their own copy.
- `src/composables/useSeasonForm.ts` checks the form with the contract and the shared overlap rule. `src/lib/seasonChanges.ts` works out what a change does to the other seasons, for the confirmation text. `src/lib/seasonDates.ts` formats dates and finds today in the team's timezone.
- `src/components/seasons/` holds the sheets: `SeasonSheet.vue` (add and edit), `DeleteSeason.vue`, `TimeZoneSheet.vue`, `StaleSeason.vue` (someone else changed it first), and `ConfirmDialog.vue`.

**Dialogs** (#633, #662). `src/composables/useDialog.ts` opens and closes every modal `<dialog>`: where focus goes first and afterwards, staying open while a save runs even when Esc is pressed twice, asking before unsaved input is lost, and closing on a tap outside. A component binds it with `v-on`.

**API adapter** (`src/lib/api.ts`).

- `src/lib/newerResponse.ts` lets a tab that is older than the server keep working: it drops fields it doesn't know, and reads a flag the server no longer sends as off (#631).
- `mayHaveSaved` marks a write whose answer was lost or unreadable. The team, decks, archetypes, and seasons pages then load the current data again, and creating a team looks for the new one before sending a second request. A retried new match or deck also reuses its idempotency key.
- Every `/api/v1` write a person waits for has a timeout, so none can stay pending for good. Sign-in and sign-out have none.

**Browser storage.** `src/lib/storage.ts` holds three kinds of key, `mt:last-deck:<membership>`, `mt:last-details:<membership>`, and `mt:last-team`. All are cleared on sign-out, on a lost session, and after joining a team. Leaving a team clears only `mt:last-team`.

**Tests.** The table of every match details and seasons rule, with its test, is in the description of [#730](https://github.com/HoloPollock/MagicTracking/pull/730). The rest have their own end-to-end tests: `two-team-regression`, `team-switch`, `create-team`, and `leave-team` for teams, `teammate-opponent`, and `dialog-esc` and `sheet-close` for dialogs, all `tests/e2e/*.spec.ts`. Test data comes from the builders in `tests/builders/`, which parse it with the shared contracts (#630), and an e2e test that calls an unstubbed API route fails (#449).

#### Differences from FRONTEND_ARCHITECTURE.md

The go-live list ("Proposed updates to the design docs (frontend)") still applies, except that the catch-all not-found page is now public. These are new:

| Section | It says                                                                                    | What shipped, and why                                                                                                                                                                                                                                                                            |
| ------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| §3      | Pages live at `/`, `/results`, `/matches/[id]`, `/decks`, `/team`, and `/admin/archetypes` | They live under `/t/:teamId`, so a link always names its team; the old addresses redirect (#450). `/t/:teamId/seasons` and `/teams/new` are new (#649, #456)                                                                                                                                     |
| §4      | The bootstrap is fetched from `/api/v1/bootstrap` on startup                               | It is fetched per team, `/api/v1/teams/:teamId/bootstrap`, on the first page of that team and again on a switch (#450)                                                                                                                                                                           |
| §5      | The draft has a deck, opponent, entry mode, result, draw confirmation, and note            | It also has an optional teammate (#421) and three optional match details (#550)                                                                                                                                                                                                                  |
| §5      | After a save, everything but the deck is cleared                                           | Platform and play context stay for the next match, for up to 12 hours, as the owner approved in mockup 545 (#678)                                                                                                                                                                                |
| §7      | When access is removed, show access-required                                               | The team's own page says access was removed and links to the viewer's other teams, because losing one team no longer means having none. `/access-required` is for someone with no team at all (#450, #457). The remembered deck and match details of that team stay on the device until sign-out |
| §8      | Component folders are `logger`, `results`, `decks`, and `team`                             | `src/components/seasons/` is new. The styles its sheets share are in `src/components/seasons/season-sheet.css`, loaded scoped by each (#649, #679)                                                                                                                                               |

#### Known limits

- **Switching team from Seasons opens the other team's Log,** not its Seasons page. `src/components/TeamSwitcher.vue` lists the pages that carry over, and Seasons isn't one of them. The other team may also have the flag off.
- **Keyboard-only logging takes more Tabs with match details on:** one to pass the closed section when it is empty, two when it holds values, because the chip has its own "Clear details" button. Taps are the same (#694).
- **Saving the remembered deck has no timeout,** and a team switch waits for every write. If the server never answers that one request, the switcher stays disabled until the browser gives up on it (`src/composables/useRememberedDeck.ts`).
- **A flag change shows only when the bootstrap is read again:** after a reload, a team switch, joining a team, a change to the viewer's own role, or a match save that answers 404 (#705).
- **A deleted season can stay in the list** if the answer to the delete, the reload after it, and the reload after the second try are all lost. The page says the season is deleted and that the list couldn't refresh (#722).
- **Creating a team can still make two teams** in the cases listed under P0.5 server, Known limits (#709).
- **Large pages.** The biggest are now `src/pages/TeamPage.vue` at about 740 lines and `src/pages/ResultsPage.vue` at about 650.
- **`shortcut:` / `ponytail:` comments:** none in `src` or `tests/e2e`. The two in the go-live list are gone.

The go-live limit "One team per session" no longer holds, and the comment list and page sizes there are replaced by the ones above. The other limits still hold.

#### Proposed updates to the design docs (P0.5 frontend)

For the owner to decide. These bring FRONTEND_ARCHITECTURE.md in line with the table above.

1. **§1:** mark multiple teams, seasons, and match details as shipped (#431, #640, #548).
2. **§3:** list the pages under `/t/:teamId`, add Seasons and `/teams/new`, and say that old addresses redirect to the last team used.
3. **§4:** say that the bootstrap is per team, and that switching teams clears the old team's data.
4. **§5:** add the teammate and match details to the draft, and platform and play context to what stays after a save.
5. **§6:** name the teammate switch, and the season that picking a format selects.
6. **§7:** say that losing one team shows that team's own message, and that access-required is for someone with no team. Decide whether losing a team should also clear its remembered deck and match details from the device; today only sign-out, a lost session, or joining a team does.
7. **§8:** add the seasons folder.

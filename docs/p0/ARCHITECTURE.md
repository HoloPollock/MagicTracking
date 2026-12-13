# P0 as-built architecture

What P0 actually shipped, as of go-live on 2026-12-12 (#306). The plans are [BACKEND_ARCHITECTURE.md](../../BACKEND_ARCHITECTURE.md) and [FRONTEND_ARCHITECTURE.md](../../FRONTEND_ARCHITECTURE.md). Where the build differs from them, each section says so, and the differences are collected under [Proposed updates to the design docs](#proposed-updates-to-the-design-docs) for the owner to decide. Agents don't edit the design docs for this (ROADMAP M10). This is a snapshot at go-live: later changes are recorded in their own PRs, not here.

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

_To be written by the frontend lane (separate ticket)._

## Platform

_To be written by the ops lane (separate ticket)._

## Server

### API

Every route file under `server/api/` (`git ls-files server/api`, 35 files). Paths under `/api/v1` unless they start with `/api/`.

**Who may call:** _anyone_ needs no session. _Signed in_ needs a session but no membership. _Member_ means signed in with an active membership, resolved from the database on every request by `resolveMembership` (`server/policies/membership.ts`), usually through `requireViewer` (`server/utils/viewer.ts`); otherwise `401 unauthenticated` or `403 access_removed`. _Owner_ means the member who reported the match or owns the deck; admin status grants no write access to another player's rows. Every `/api/v1` request other than GET, HEAD, and OPTIONS must also pass the same-origin check.

| Method | Path                       | Who may call                                                                          | File                                          |
| ------ | -------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------- |
| any    | `/api/**` (no other match) | anyone; answers a JSON `404 not_found`, never `index.html`                            | `server/api/[...].ts`                         |
| any    | `/api/auth/**`             | anyone; only sign-in/social, callback/:provider, get-session, sign-out; else JSON 404 | `server/api/auth/[...].ts`                    |
| POST   | `/api/auth/test-sign-in`   | test mode only, else 404                                                              | `server/api/auth/test-sign-in.post.ts`        |
| GET    | `/access`                  | signed in                                                                             | `server/api/v1/access.get.ts`                 |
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

**How the code is laid out.** Handlers stay thin and call one function in `server/services/` (`access`, `archetypes`, `bootstrap`, `decks`, `flags`, `invites`, `match-list`, `matches`, `members`, `purge`, `reports`). Services own the transaction and the authorization; capability rules are pure functions in `server/policies/permissions.ts`. Pure rules shared with the SPA are in `shared/domain/`: `shared/domain/match-result.ts` (PRODUCT_DESIGN §6 result validation), `shared/domain/record-summary.ts` (W/L/D, win rate, two-sided 95% Wilson with z = 1.959963984540054, null with no decisive matches), `shared/domain/archetype-name.ts` (normalization), and `shared/domain/resolve-flags.ts`. The common reporting query is `server/db/queries/filtered-matches.ts`; the match list uses a keyset cursor. Path IDs are validated once by the shared UUID schema in `shared/contracts/common.ts` (#194).

**Middleware and config** (all in `vite.config.ts`; there is no `server/middleware/` or `server/plugins/`): the request-ID middleware on `/api/**`, the same-origin middleware on `/api/v1/**`, `server/utils/error-handler.ts` as the error handler, and `cache-control: private, no-store` on every `/api/**` response.

**Idempotent create.** `POST /matches` takes an idempotency key. The `idempotency_record` row (actor, operation, key, request hash, response) commits in the same transaction as the match. An identical retry returns the stored response; the same key with a different body is `409 idempotency_conflict`. Records older than 24 hours are purged daily.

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

**Connection.** `server/db/client.ts` opens one `pg.Pool` per function instance (max 5, 5 s connect timeout) from `DATABASE_URL`, Neon's pooled string in production. `server/db/tls.ts` upgrades `sslmode=require|prefer|verify-ca` to `verify-full` (#388). `server/db/health.ts` backs `/health/db`, which reports the last applied migration (#117).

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
2. **§8 API: routes not in the outline.** Add `GET /access`, `POST /invites/preview`, and `GET /sign-in-error` (#109, #128); `GET /health` and `GET /health/db` (#32, #117); `GET /cron/purge-expired` (#274); and the test-mode-only `POST /api/auth/test-sign-in` (#105) and `GET /test-flag` (#294). Also note the JSON 404 catch-all and that `/api/auth/**` allows only four paths.
3. **§8 errors: the code list.** List the twelve shipped codes and statuses from `shared/contracts/errors.ts` (#19), including `in_use`, `rate_limited`, and `unavailable`, which §8 doesn't name.
4. **§6 invite redemption step 2.** The "short-lived server-managed join state" is a signed HTTP-only cookie holding the invite ID, not a server-side row (`server/utils/join-state.ts`, #210, #217).
5. **§6 removed members.** §6 calls "removed members aren't reactivated by a link; an admin restores them" a policy to confirm. It shipped that way (#201). Proposed: record it as decided.
6. **§4 connections.** The app uses one pooled `DATABASE_URL` with TLS forced to `verify-full` (#388); migrations run from the `.github/workflows/migrate.yml` workflow with a connection string from the Neon CLI, and no code reads `DATABASE_URL_UNPOOLED`. Proposed: describe this instead of the open "separate migration connection as appropriate".
7. **§5 data model: purge and flags.** Add the purge of expired sessions, verifications, and old invites (#274) next to the 24-hour idempotency purge in §7, and add `feature_flag` to the §5 table (§11 already describes flags).
8. **§10 abuse controls.** Rate limits are Vercel Firewall rules, not an app store or code (runbook, #233, #305).

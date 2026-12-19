# Threat model

Standing input for the weekly security audit and the daily diff review.

Last reviewed: 2026-12-19, main 6325e44

**Who keeps this current:** the Security Auditor proposes replacement text on a `from:security` issue; the backend lane commits it and QA merges. A PR that adds a principal, boundary, entry route, cookie, or secret updates this doc in the same PR.

## Principals (lowest trust first)

anonymous internet caller · author of a PR from a fork of the public repo · signed-in user with no active membership (may create a team and become its admin while the `multiTeam` flag is on) · removed member, or one who left · member of another team (roles are per membership, so an admin of team A is an outsider to team B) · `member` · `team_sharer` (member + own invites) · `admin` (roster, roles, remove and restore, archetype rename/merge, all invites, in that team only) · Vercel scheduler (cron bearer secret) · operator (CLIs in `server/cli/` with `DATABASE_URL`; `workflow_dispatch` workflows with `NEON_API_KEY`, which anyone with write access can start).

## Sensitive data

- **Credentials:** session tokens/cookies, invite tokens (only SHA-256 stored), `mt_join` cookie, OAuth `code`/`state`/PKCE, `BETTER_AUTH_SECRET` (also signs `mt_join`), `AUTH_EMAIL_HMAC_KEY`, `GOOGLE_CLIENT_SECRET`, `DISCORD_CLIENT_SECRET`, `CRON_SECRET`, `DATABASE_URL`, `DATABASE_URL_UNPOOLED` (set but unused), `NEON_API_KEY`, `QA_ROUTINE_TOKEN`.
- **Personal data:** display names (one per team), team names, match notes and other typed text (retry records copy a save for 24 hours), provider subject ID, email hash (guessable if the HMAC key leaks), `user.id`/`membership.id`, session times. Retention decisions are in #108.
- **Integrity-critical:** membership role/status, match/deck ownership and versions, archetype canonical mappings, feature flag rows, `team.emptied_at` and `team.created_by_user_id`, the migration history.

## Trust boundaries and the control that holds each

| Boundary                       | Control (file)                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| anonymous → session            | Better Auth OAuth (Google/Discord only, no passwords, linking off; `server/auth/auth.ts`) behind the `/api/auth` allowlist: `sign-in/social`, `callback/<provider>`, `get-session`, `sign-out`, else 404 (`server/api/auth/[...].ts`). `server/api/auth/test-sign-in.post.ts` and `server/api/v1/test-flag.get.ts` answer 404 unless `isTestModeEnabled`: `AUTH_TEST_MODE=1`, `NODE_ENV` not production, no `VERCEL_ENV`                  |
| session → team                 | the team comes only from the path. `server/utils/team-path-middleware.ts`, then each handler (`server/utils/viewer.ts`), reads the caller's membership in that team from the DB on every request (`server/policies/membership.ts`): not theirs or no such team is the same 404, their removed membership is 403                                                                                                                           |
| session → new team             | `POST /api/v1/teams` is a 404 while `multiTeam` is off; at most 3 created teams the caller is still active in, counted under a lock on their `user` row (`server/services/teams.ts`)                                                                                                                                                                                                                                                      |
| member → admin                 | pure checks in `server/policies/permissions.ts`, re-checked under `FOR UPDATE` (`server/services/members.ts`); last-admin guard on demote, remove, leave, and erase                                                                                                                                                                                                                                                                       |
| member → another member's rows | owner check in `lockOwnMatch` and `lockOwnDeck` (`server/services/matches.ts`, `server/services/decks.ts`); admins get no write access                                                                                                                                                                                                                                                                                                    |
| team → team                    | `team_id` predicates in every service and composite FKs (`server/db/schema/`); resource IDs validated inside the path team; roles and flags resolved per membership. Tests: route matrix in `tests/integration/server.test.ts`, `tests/unit/server/api/route-scope.test.ts`, `tests/e2e/two-team-regression.spec.ts`                                                                                                                      |
| cross-site → mutation          | same-origin middleware on every non-GET/HEAD/OPTIONS `/api/v1/**` request: `Origin` must equal the `BETTER_AUTH_URL` origin, else `Sec-Fetch-Site: same-origin`; refuses when the variable is unset (`server/utils/same-origin.ts`). It runs before the team-path middleware (`vite.config.ts`). JSON-only bodies, `HttpOnly` `SameSite=Lax` cookies, Better Auth's own origin check on `/api/auth`                                       |
| invite holder → membership     | 32 random bytes, only the hash stored (`server/services/invites.ts`); `mt_join` holds the invite id and an HMAC for 10 minutes, never the token (`server/utils/join-state.ts`); `POST /api/v1/join` re-checks expiry, revocation, and the creator's authority in one transaction, creates `member` only in the invite's own team, and never changes an existing membership, so removed members stay removed (`server/services/access.ts`) |
| member → leaving, emptied team | `DELETE /api/v1/teams/:teamId/me` (behind `multiTeam`) revokes the leaver's links and keeps their sessions; the sole member leaving sets `emptied_at` (`server/services/teams.ts`). The purge deletes that team's data 30 days later, after re-checking for active members under a row lock (`server/services/purge.ts`)                                                                                                                  |
| browser → server input         | Zod contracts, 16 KiB body cap, 1 KiB for join, preview, and create team (`server/utils/validate.ts`); no `v-html` in `src/`; CSP `default-src 'self'` with no `unsafe-*`, `frame-ancestors 'none'` (`vercel.json`)                                                                                                                                                                                                                       |
| server → DB                    | one pool on `DATABASE_URL` with weak `sslmode` values pinned to `verify-full` (`server/db/tls.ts`, `server/db/client.ts`); generic `internal` errors (`server/utils/errors.ts`); logs hold IDs, path, and codes, never messages, bodies, or query strings (`server/utils/request-id-middleware.ts`)                                                                                                                                       |
| server → OAuth providers       | provider tokens blanked before every write and by `CHECK` constraints (`server/auth/auth.ts`, `server/db/schema/auth.ts`); no provider API calls after sign-in                                                                                                                                                                                                                                                                            |
| scheduler → purge              | `Authorization: Bearer CRON_SECRET`, both sides hashed then compared in constant time, 503 if unset (`server/utils/cron-auth.ts`)                                                                                                                                                                                                                                                                                                         |
| operator → production DB       | `.github/workflows/migrate.yml`, `.github/workflows/bootstrap-admin.yml`, `.github/workflows/set-flag.yml`, `.github/workflows/erase-member.yml`: a production target runs in the `production` GitHub environment and needs a typed confirmation. Both environments allow only `main` (owner evidence, #107; not visible in source)                                                                                                       |
| operator → feature flags       | `server/cli/set-flag.ts` sets a global, team, or membership row for declared keys (`shared/flags.ts`) and existing IDs only; the server resolves membership over team over global, and a flagged route is a 404 when off (`server/services/flags.ts`). Production changes need a verified owner request (`docs/ops/RUNBOOK.md`, "Turn a flag on or off")                                                                                  |
| fork PR → secrets/routines     | `.github/workflows/checks.yml`, `.github/workflows/rules.yml`, `.github/workflows/webkit.yml`, and `.github/workflows/qa-ready-relay.yml` run on `pull_request` with read-only or no permissions and no secrets; `.github/workflows/qa-dispatch.yml` runs from `main` on `workflow_run`, requires a same-repo head and a non-null PR, and never checks out code                                                                           |

## High-value targets

1. Becoming a member of a team without a valid invite for it, or an admin without being made one. Creating your own team is allowed.
2. Reading or writing another team's rows by sending its team ID or resource IDs; writing or deleting another member's matches or decks.
3. Stealing or replaying a session or invite token, forging `mt_join`, or forcing test sign-in on a deployment.
4. Personal data or secrets reaching logs, error bodies, the public repo, or the public runs branch.
5. Running code with `NEON_API_KEY` or `QA_ROUTINE_TOKEN` from an untrusted branch or fork.
6. Irreversible data loss: erase-member on the wrong person, a bad migration, the purge deleting a team that still has an active member.
7. Turning a flag on for the wrong scope, or getting past the team-creation cap to fill the database.

## Accepted risks

- Rate limits are Vercel Firewall rules per IP, not app code; on staging and previews they only count requests already past Vercel Authentication (`docs/ops/RUNBOOK.md`, "Rate limits").
- Teammates see each other's notes and history by design (PRODUCT_DESIGN §4); erasure keeps matches and decks (`server/cli/erase-member.ts`).
- Any signed-in user can create teams. The cap of 3 counts only teams they are still in, so leaving and creating again, or more accounts, gets past it; invites, members, and matches per team are not capped (`docs/teams/MULTI_TEAM.md` §7).
- Removing a member deletes their sessions only when they have no other active team; access to the removed team still ends at once (`server/services/members.ts`).
- Outsider interactions on GitHub are limited to collaborators until 2027-01-11; agent intake from outsiders reopens then (#107).
- `.github/workflows/migrate.yml`, `.github/workflows/bootstrap-admin.yml`, and `.github/workflows/set-flag.yml` have no in-file `main` guard and rely on the environment branch policy (#107).
- Migrations connect with the raw `DATABASE_URL`, without the `verify-full` pin (`drizzle.config.ts`; #107).
- Vercel's own request logs can hold IP address and browser, for 1 day (`docs/ops/RUNBOOK.md`, "Observability").

## Open questions

No question in #107 is waiting for an answer (body of 2026-12-17). Its standing watch items:

- Neon-key workflows without a `main` guard: re-confirm the environment branch policy if environment settings change (#107).
- The collaborators-only interaction limit lapses on 2027-01-11 (#107).
- Production `BETTER_AUTH_URL`: re-check after any production environment change (#107).
- QA dispatch: dropping the same-repo check, or adding a checkout or PR text to `run:`, is a finding (#107).
- Not in #107 yet: whether Vercel's request logs keep the OAuth callback query string.

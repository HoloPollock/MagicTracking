# MagicTracking architecture (security view), main f7657d3

**Product and principals.** A team Magic: The Gathering match tracker, now multi-team and live in production. Lowest trust first:
- an anonymous internet caller;
- a fork-PR author on the public GitHub repo (interactions currently limited to collaborators, a hosted setting);
- a signed-in user with no membership (Google or Discord OAuth only; no passwords; account linking off), who may create teams (flag `multiTeam`, capped by `CREATED_TEAMS_MAX`) and redeem invites;
- a removed member (403 `access_removed` in that team only);
- per team: `member`, `team_sharer` (member plus own invites), `admin` (roster, roles, remove/restore, archetype rename/merge, all invites). A user can hold different roles in different teams;
- the Vercel scheduler (cron bearer secret);
- operators: CLIs in `server/cli/*` holding DATABASE_URL, and workflow_dispatch workflows holding NEON_API_KEY through GitHub environments.

Protected resources: each team's matches, decks, archetypes, roster and notes; sessions; invite tokens; membership and role state; feature flags; the production and dev databases; QA_ROUTINE_TOKEN; the sign-in flow.

**Comparable baseline.** None source-grounded beyond Better Auth 1.7.29 defaults (social OAuth, its own origin check on `/api/auth`, `testUtils` plugin). Better Auth's source is not available locally.

**Stack.** TypeScript: Vue 3.5 SPA (`src/`), Nitro 3 RC API via the Vite plugin (`vite.config.ts:14-32`), Better Auth (`server/auth/auth.ts`), Drizzle 0.45 + pg on Neon Postgres (one DB role, pool of 5, no RLS), migrations 0000-0008, Zod 4 contracts in `shared/contracts`. Deployed on Vercel. `vercel.json` sets CSP (`'self'` only, `frame-ancestors 'none'`, `form-action 'self'`), XFO DENY, nosniff, `Referrer-Policy: no-referrer`, and a daily cron GET of `/api/v1/cron/purge-expired`. `/api/**` is `private, no-store`. **Local execution is blocked:** `node_modules/` is absent and installing is forbidden; cgroups are not writable and read-only mounts and disk limits are unproven. All checks are source-only.

**Entry surfaces.**
- `server/api/auth/[...].ts`: regex allowlist `sign-in/social|callback/[a-z]+|get-session|sign-out`, else 404. Not covered by the same-origin middleware.
- `auth/test-sign-in.post.ts`, `v1/test-flag.get.ts`: gated by `isTestModeEnabled` (`AUTH_TEST_MODE==='1' && NODE_ENV!=='production' && !VERCEL_ENV`, `auth.ts:31-35`).
- Public: `v1/health`, `v1/health/db` (latest migration hash/time), `v1/sign-in-error` (closed-set redirect), `v1/invites/preview` (sets HMAC `mt_join` cookie), `v1/cron/purge-expired` (Bearer CRON_SECRET, `server/utils/cron-auth.ts`; 503 if unset).
- Session-only, outside the team path: `GET/POST v1/teams`, `POST v1/join`.
- `v1/teams/[teamId]/**` (all team data): archetypes (+patch, merge), decks, invites, matches, `me` (DELETE = leave), `me/name`, `me/preferences`, members, reports.
- SPA inputs: `?next` (`safeNextPath`), `/join#token`, `/t/:teamId/**`, query filters, localStorage `mt:last-team`. No v-html.
- CLI and CI: `server/cli/{first-admin,erase-member,set-flag}`; workflows `migrate`, `erase-member`, `bootstrap-admin`, `set-flag`, `neon-integration` (NEON_API_KEY; production targets need a typed confirm; only erase-member and neon-integration carry an in-file `refs/heads/main` guard); public-PR workflows `checks`, `rules`, `webkit`, `qa-ready-relay` (no secrets); `qa-dispatch` (workflow_run from main, `routines` env, same-repo head check). Actions pinned by tag. `scripts/agents/pr-rules.sh` and `scripts/ops/*` run in CI or operator shells.

**Important paths.**
- Middleware order (`vite.config.ts:15-28`): request-id (`/api/**`) → same-origin (non-GET `/api/v1/**`; Origin must equal BETTER_AUTH_URL origin, else `Sec-Fetch-Site: same-origin`; fails closed) → team-path (`/api/v1/teams/**`).
- `team-path-middleware.ts` regex-extracts `teamId`, then session → `resolveMembership` (`server/policies/membership.ts`, DB read on every request, filter on userId AND teamId, `isPathId`, no default team): 401 / 404 (malformed, unknown, non-member) / 403 removed. Handlers resolve again with `requireViewer` (`server/utils/viewer.ts`) from the router param — two parsers of one path. `matches.post` resolves a third time inside its transaction.
- Tenant scope lives in services: `eq(x.teamId, viewer.teamId)` plus composite FKs `(id, team_id)` (migration 0008). Own-only writes through `lockOwnMatch`/`lockOwnDeck`. Teammate opponent: `resolveOpponentMember` keeps the team predicate.
- Bodies: `server/utils/validate.ts` (JSON only, 16 KiB; 1 KiB for join, preview, teams); strict Zod objects.
- Invites: 32 random bytes, sha256 stored; `checkInvite` FOR SHARE; `mt_join` = inviteId.iat.HMAC(BETTER_AUTH_SECRET), 600 s; `redeemInvite` inserts role `member` with onConflictDoNothing; no reactivation of removed members.
- Members: `updateMember` re-checks admin inside the transaction under FOR UPDATE; last-admin guard on demote, remove, leave and erase. Removal deletes the user's sessions only when no other active membership remains.
- Teams: `createTeam` locks the user row and counts created teams against the cap; `leaveTeam` locks team then memberships, sets `emptied_at` when the last member leaves; `purge.ts` hard-deletes teams emptied over 30 days ago that still have no active member, plus expired sessions, verifications, invites and idempotency rows.
- Flags: `server/services/flags.ts` reads membership/team/global rows; `requireFlag` returns 404.
- Logging: `request-id-middleware` logs requestId, method, path without query, status, error class/code only.

**Trust boundaries and strongest controls.**
- anonymous → session: OAuth via the allowlist; test routes behind the env gate.
- session → team: per-request membership resolve in middleware and handler.
- team → team: `teamId` predicates and composite FKs.
- member → admin: `permissions.ts` plus in-transaction re-check.
- member → another member's records: owner check in the lock helpers.
- cross-site → mutation: same-origin middleware and SameSite=Lax cookies.
- invite holder → membership: token hash, creator re-check, `member` role only.
- scheduler → purge: cron secret.
- fork PR → secrets and routine: `pull_request` only, plus the dispatch head-repository check.
- write-access user → production DB: typed confirms and GitHub environment rules (hosted, not source-visible).

**Prior coverage.** Run 1 (926451c) and run 2 (7b01cf6), both quick: 0 confirmed. Run 2 left one `needs_validation` lead, `ci-neon-key-dispatch-workflows-lack-main-ref-guard`; `bootstrap-admin.yml` and `set-flag.yml` changed since (production targets), so it is current work, not an exclusion. Run 2 deferred three units, first in this run's order: archetype + invite routes; health, health/db, sign-in-error, me/preferences; the SPA `/join#token` fragment and header claims. Since run 2 the whole API moved under `teams/[teamId]` (multi-team), with new team create/leave, emptied-team purge, teammate opponent (0007), migration 0008, CLI and logging changes. Every other unit is therefore changed-source work. No carried confirmed exclusions.

**Companion selection.**
- WEB-PROTOCOL-AND-AUTH: Browser-session, Federated-identity (cookie sessions, OAuth, same-origin control).
- DATA-ISOLATION-AND-LIFECYCLE: Tenant, Derived-data, Deletion/revocation (multi-team rows, purge, erase, leave, flags).
- SUPPLY-CHAIN-AND-RELEASE: CI and automation, Dependency/build-input.
- CLIENT-SIDE: UI-redress and navigation, browser storage (next-path, join fragment, last-team).
- CLOUD-AND-DEPLOYMENT: Configuration and secret lifecycle (vercel.json cron and headers, env-gated test mode, environment secrets).

Excluded: RESOURCE-EXHAUSTION (only per-request caps are source-visible; rate limits are deploy-level; stress forbidden), AI-AND-LLM, DESKTOP-MOBILE, MEMORY-SAFETY, PROTOCOLS-RPC (no such surfaces).

# MagicTracking architecture (security view), main 7b01cf6

**Product and principals.** A team Magic: The Gathering match tracker. Lowest trust first, the principals are:
- an anonymous internet caller;
- a fork-PR author on the now-public GitHub repo;
- a signed-in user with no membership (Google or Discord OAuth only; email and password off, account linking off);
- a removed member;
- `member`, `team_sharer` (member plus their own invites), and `admin` (roster, roles, removal and restore, archetype rename and merge, all invites);
- the Vercel scheduler (cron bearer secret);
- operators: CLIs under `server/cli/*` that hold DATABASE_URL, and workflow_dispatch workflows that hold NEON_API_KEY in GitHub environments.

Protected resources: team data (matches, decks, archetypes, roster, notes), sessions, invite tokens, membership and role state, feature flags, production and dev databases, the QA routine token, and the sign-in flow.

**Comparable baseline.** None is source-grounded, apart from Better Auth 1.7.29 defaults: social OAuth, its own origin check on /api/auth, and the `testUtils` plugin.

**Stack.** TypeScript, with:
- a Vue 3.5 SPA (`src/`);
- a Nitro 3 RC API via the vite plugin (`vite.config.ts:9-26`);
- Better Auth configured in `server/auth/auth.ts:94-132`;
- Drizzle 0.45 + pg on Postgres (Neon), with migrations 0000-0006;
- Zod 4 contracts in `shared/contracts`.

`vercel.json` sets security headers on `/(.*)`: CSP `default-src 'self'`, `frame-ancestors 'none'`, XFO DENY, nosniff, no-referrer. It also schedules a daily GET of `/api/v1/cron/purge-expired`. API responses are `private, no-store`. **Local execution is blocked:** `node_modules/` is absent and installing is forbidden, and read-only mounts plus disk/memory cgroup limits are unproven. All checks are therefore source-only, and Better Auth's own source is not available.

**Entry surfaces.**
- `server/api/auth/[...].ts`: allowlist `sign-in/social|callback/[a-z]+|get-session|sign-out`, else 404.
- `auth/test-sign-in.post.ts` and `v1/test-flag.get.ts`: gated by `isTestModeEnabled` (`AUTH_TEST_MODE==='1' && NODE_ENV!=='production' && !VERCEL_ENV`, auth.ts:32).
- Public: `v1/health`, `health/db`, `sign-in-error`, `invites/preview` (sets HMAC `mt_join` cookie), and `cron/purge-expired` (Bearer CRON_SECRET via `server/utils/cron-auth.ts`; 503 if unset; sha256 + timingSafeEqual; deletes idempotency rows, sessions, verifications, and old invites in `server/services/purge.ts`).
- Session-only: `access`, `join`, `bootstrap`.
- `requireViewer`: matches, decks, archetypes, invites, members, `me/name` (new), `me/preferences`, and reports.
- SPA inputs: `?next` (`safeNextPath`), `/join#token`, and query filters. There is no v-html. Storage holds ids only.
- CLI and CI:
  - `server/cli/{first-admin,erase-member,set-flag}.ts`.
  - Privileged workflow_dispatch workflows that hold `NEON_API_KEY`: `migrate.yml` (also on push to main for dev), `erase-member.yml`, `bootstrap-admin.yml`, `set-flag.yml`, and `neon-integration.yml`. Only erase-member and neon-integration have a `refs/heads/main` guard. Environment branch policies are not source-visible.
  - Public-PR workflows: `checks.yml`, `rules.yml`, `webkit.yml`, and `qa-ready-relay.yml`, all on `pull_request` with read-only or empty permissions and no secrets.
  - `qa-dispatch.yml`: workflow_run from main, `routines` env, `QA_ROUTINE_TOKEN`, requires a same-repo head.
  - Actions are pinned by tag.

**Important paths.**
- Session → `requireViewer` (`server/utils/viewer.ts`) → `resolveMembership`, read from the DB on every request (`server/policies/membership.ts`).
- Non-GET `/api/v1/**` passes `same-origin-middleware` (Origin == BETTER_AUTH_URL origin, else `Sec-Fetch-Site: same-origin`; fails closed). `/api/auth/**` relies on Better Auth's check.
- `request-id-middleware` on `/api/**` wraps errors.
- Bodies: `server/utils/validate.ts` (JSON only, 16 KiB; 1 KiB for join and preview).
- Invites: sha256 token, `checkInvite` with FOR SHARE, `mt_join` cookie (inviteId.iat.HMAC(BETTER_AUTH_SECRET), 10 min), then `redeemInvite` with onConflictDoNothing.
- Members: role, status, and last-admin guard under FOR UPDATE. `renameSelf` scoped to `viewer.membershipId`.
- Erasure CLI: deletes sessions, accounts, and the user; keeps matches; refuses the last admin (migration 0004).
- Matches and decks: own-only writes via `lockOwnMatch`/`lockOwnDeck`, idempotency keyed by actor+op+key, team predicate in `filtered-matches.ts`, and a parameterized cursor.
- Flags: `server/services/flags.ts` reads membership, team, and global rows; `shared/domain/resolve-flags.ts` resolves them; `requireFlag` returns 404.

**Trust boundaries and strongest controls.**
- anonymous → session: OAuth via the allowlist; test routes behind the env gate.
- session → team: membership from the DB on each request.
- member → admin: `permissions.ts` plus an in-transaction re-check.
- member → another member's records: owner check in the lock helpers.
- team → team: teamId predicates and composite FKs.
- cross-site → mutation: same-origin middleware and SameSite=Lax cookies.
- invite holder → membership: token hash, creator re-check, `member` role only.
- scheduler → purge: the cron secret.
- fork PR → secrets and routine: `pull_request` only, plus the dispatch head_repository check.
- write-access user → production DB: workflow guards and GitHub environment rules. The rules are not source-visible.

**Prior coverage.** Run 1 (926451c, quick) had 0 confirmed and 0 needs_validation records. It deferred two units: (1) GET access and decks; (2) middleware registration, validate.ts, error-handler, and migrations vs schema. Since then, source has changed in the cron and purge code, flags, the erase-member, set-flag, and first-admin CLIs, `me/name`, request-id-middleware, join, auth, test-sign-in, the members, matches, and decks services, the schema (migrations 0004-0006), `vercel.json`, and nine new workflows. The repository is now public. There are no carried confirmed exclusions. Archetype and invite-create routes are unchanged (prior covered, same source).

**Companion selection.**
- WEB-PROTOCOL-AND-AUTH: Browser-session, Federated-identity (cookie sessions, OAuth, same-origin control).
- DATA-ISOLATION-AND-LIFECYCLE: Tenant, Derived-data, Deletion/revocation (multi-team rows, purge, erase, flags).
- SUPPLY-CHAIN-AND-RELEASE: CI and automation, Dependency/build-input (public-repo PR workflows, privileged dispatch).
- CLIENT-SIDE: UI-redress and navigation (next-path, join fragment).
- CLOUD-AND-DEPLOYMENT: Configuration and secret lifecycle (vercel.json cron and headers, env-gated test mode, GitHub environment secrets).

Excluded: RESOURCE-EXHAUSTION (no shared-availability boundary beyond per-request caps; stress forbidden), AI-AND-LLM, DESKTOP-MOBILE, MEMORY-SAFETY, and PROTOCOLS-RPC (no such surfaces).

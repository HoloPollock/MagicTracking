# MagicTracking architecture (security view), main e74a98b

**Product and principals.** A multi-team Magic: The Gathering match tracker, live in production. Lowest trust first:
- anonymous internet caller;
- fork-PR author on the public GitHub repo (interactions limited to collaborators until 2027-01-11, a hosted setting);
- signed-in user with no membership (Google or Discord only; no passwords; linking off): may create teams (cap 3 created and still active) and redeem invites;
- scheduled Claude agents (eight, `agents/*.md`), all acting as the owner's GitHub account: QA runs PR-head code and is the only role that merges; Ops alone holds Vercel and Neon credentials; all read public issue, PR and comment text, which README §9 says to treat as data (a written rule, not an enforced one);
- removed member (403 `access_removed` in that team only);
- per team: `member` (reads all team data including notes; writes own matches, decks, name, preference; creates archetypes; leaves), `team_sharer` (plus own invites), `admin` (roster, roles, remove/restore, archetype rename/merge, seasons, team timezone, all invites). Roles differ per team;
- Vercel scheduler (cron bearer secret);
- operators: `server/cli/*` with DATABASE_URL, and workflow_dispatch workflows with NEON_API_KEY;
- anyone who can merge to `main`: a push runs clearly additive migrations on production unattended, and runs repo code (`scripts/ops/pending-migrations.ts`, dependencies) in jobs holding NEON_API_KEY.

Protected resources: each team's matches, decks, archetypes, seasons, roster and notes; sessions; invite tokens; roles; flags; production and dev databases; five `*_ROUTINE_TOKEN`s; the sign-in flow.

**Comparable baseline.** None source-grounded beyond Better Auth 1.7.29 defaults; its source is not available locally.

**Stack.** TypeScript: Vue 3.5 SPA (`src/`), Nitro 3 RC / h3 2.0 API via the Vite plugin (`vite.config.ts:14-32`), Better Auth (`server/auth/auth.ts`), Drizzle 0.45 + pg on Neon (one DB role, pool 5, no RLS), migrations 0000-0010, Zod 4 contracts in `shared/contracts`. Vercel: `vercel.json` sets CSP (`'self'`), XFO DENY, nosniff, no-referrer, daily purge cron. **Local execution is blocked:** `node_modules/` is absent (installing is forbidden) and the combined sandbox (read-only recursive view plus memory, pids and disk limits) is unproven. All checks are source-only.

**Entry surfaces.** (`T/` = `server/api/v1/teams/[teamId]/`)
- `server/api/auth/[...].ts`: allowlist `sign-in/social|callback/[a-z]+|get-session|sign-out`, else 404; outside the same-origin middleware.
- Test-only: `auth/test-sign-in.post.ts`, `v1/test-flag.get.ts`, gated by `isTestModeEnabled` (`server/auth/auth.ts:33-35`).
- Public: `v1/health`, `v1/health/db`, `v1/sign-in-error` (closed-set 302), `v1/invites/preview` (sets HMAC `mt_join`), `v1/cron/purge-expired`.
- Session only: GET/POST `v1/teams`, POST `v1/join` (body token beats cookie).
- `T/**`: archetypes (+patch, merge), bootstrap, decks, invites, matches, me (DELETE = leave), me/name, me/preferences, members, reports; new: seasons (GET, POST, PATCH, DELETE), time-zone (PUT), both behind flag `seasons`; match details (platform, playContext, playDraw) behind a flag checked only when a field is sent.
- SPA inputs: `?next` (`safeNextPath`), `/join#token`, `/t/:teamId/**`, filters; localStorage last team, remembered deck, last details; sessionStorage provider and joining-team. No v-html.
- CLI and CI: `server/cli/{first-admin,erase-member,set-flag}`, `db/seed` (SEED_TARGET guard); workflows `migrate`, `erase-member`, `bootstrap-admin`, `set-flag`, `neon-integration` (NEON_API_KEY, all with in-file main guards); `start-role` and `qa-dispatch` (`routines` environment tokens); `checks`, `rules`, `webkit`, `qa-ready-relay` (pull_request, no secrets); `scripts/ops/*`, `scripts/agents/*`.

**Important paths.**
- Middleware order: request-id → same-origin (non-GET `/api/v1/**`; Origin must equal the BETTER_AUTH_URL origin, else `Sec-Fetch-Site: same-origin`; fails closed) → team-path.
- `server/utils/team-path-middleware.ts` extracts teamId, then session → `resolveMembership` (`server/policies/membership.ts`, DB read per request, userId AND teamId): 401 / 404 / 403. It stores the viewer in `event.context.viewer`; `requireViewer` (`server/utils/viewer.ts:11-15`) only reads that and refuses without it. Handlers no longer resolve again, except `T/matches.post.ts`, which resolves from the router param inside its transaction (`server/services/matches.ts:151`).
- Tenant scope: `eq(x.teamId, viewer.teamId)` in services plus composite FKs `(id, team_id)`. Own-only writes through `lockOwnMatch`/`lockOwnDeck`. Teammate opponent: `resolveOpponentMember` keeps the team predicate.
- New: `recheckMembership` (membership.ts, FOR SHARE) re-reads the caller's role inside the write transaction for matches, decks, archetypes, invites, seasons and timezone; `lockTeam` first where an insert references the team. `updateMember` re-checks its own admin row under `FOR NO KEY UPDATE` (`server/services/members.ts:73-95`); `leaveTeam` locks team, then memberships.
- Idempotency (`server/services/idempotency.ts`): advisory lock and replay keyed by membership, operation, key; stored response omits note and opponentMember.
- Reports and lists: `server/db/queries/filtered-matches.ts`, `?season=` filter uses the team timezone (string validated against `pg_timezone_names`).
- Bodies: `server/utils/validate.ts` (JSON only, streamed 16 KiB; 1 KiB for join, preview, teams); strict Zod.
- Invites: 32 random bytes, sha256 stored; `checkInvite` FOR SHARE; `mt_join` HMAC 600 s; `redeemInvite` inserts `member` only, never reactivates.
- Purge: hard-deletes teams emptied over 30 days ago with no active member (rechecked under lock), plus expired rows.
- `migrate.yml` on push to main: `production-status`, `migrate` (dev), then `production-release` when `scripts/ops/pending-migrations.ts` finds nothing to review. That classifier is a safety net, not a boundary: a merger can edit it.
- `start-role.yml`: owner-sent issue label/close events or a failed main release; checks out the default branch; sends fixed text and an issue number.
- Logging: `server/utils/log.ts` and request-id-middleware log ids, path without query, status, error class/code only.

**Trust boundaries and strongest controls.** anonymous → session: OAuth allowlist and env gate. session → team: per-request membership resolve in the middleware, handler refusal without a viewer. team → team: teamId predicates and composite FKs. member → admin: `server/policies/permissions.ts` plus in-transaction re-check. member → another member's rows: owner check in lock helpers. cross-site → mutation: same-origin middleware and Lax cookies. invite → membership: token hash, creator re-check. scheduler → purge: cron secret. fork PR or issue text → secrets/routines: event type, head-repository and sender checks. write-access user → production DB: main guards, typed confirms, GitHub environment rules (hosted).

**Accepted risks** (docs/security/THREAT_MODEL.md, "Accepted risks") are not findings: per-IP rate limits at Vercel only, uncapped invites/members/matches per team, teammates reading each other's notes, raw DATABASE_URL in migrations and psql, OAuth `code`/`state` in Vercel request logs.

**Recovery.** Production restore (RUNBOOK "Backups and restore") is an owner-approved, whole-branch point-in-time restore within 7 days; it reverts every later removal, demotion, invite revocation, session deletion and erasure. An app rollback never changes the database.

**Changed since run 4 (6ab5406).** Server: only `server/services/members.ts` (`updateMember` takes `lockTeam` first; sessions are deleted only on an active-to-removed change). Client: sign-out rejects a non-OK answer and offers a retry (`src/lib/auth.ts`, `src/composables/useSession.ts`, `useSignOut.ts`), page-load failure recovery (`src/lib/reload.ts`, `PageNotOpened.vue`), router guard rework (`src/router/guards.ts`). Dev-only overrides (minimatch, glob, ws). No workflow, schema, API route or policy change.

**Prior coverage.** Runs 1-4, all quick, 0 confirmed by the auditor. Run 4's two needs_validation leads were confirmed by developer tests and fixed (#814, #833); both are revalidation work here. Run 4 deferred two units, assigned now: agent sessions, and production restore. No carried confirmed exclusions.

**Companion selection.** WEB-PROTOCOL-AND-AUTH (cookie sessions, OAuth, same-origin, path parsing); DATA-ISOLATION-AND-LIFECYCLE (tenant rows, purge, erase, leave, flags); SUPPLY-CHAIN-AND-RELEASE (workflows, scripts); CLIENT-SIDE (navigation, storage); CLOUD-AND-DEPLOYMENT (configuration and secrets); AI-AND-LLM (agent sessions only; the product has no model feature). Excluded: RESOURCE-EXHAUSTION (rate limits are deploy-level; stress forbidden), DESKTOP-MOBILE, MEMORY-SAFETY, PROTOCOLS-RPC (no such surfaces).

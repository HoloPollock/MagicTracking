# MagicTracking architecture (security view), main 926451c

**Product and principals.** A team Magic: The Gathering match tracker. One team per user in practice (`server/policies/membership.ts:19-37` picks the oldest active membership). Principals, lowest trust first: anonymous internet caller; signed-in user with no membership (OAuth via Google/Discord only); removed member; `member`; `team_sharer` (member + own invite links); `admin` (roster, roles, removal/restore, archetype rename/merge, all invites). Operators: CLI `server/cli/first-admin.ts` (needs DATABASE_URL; only on an empty membership table). Protected resources: team data (matches, notes, decks, archetypes, roster), sessions, invite tokens, membership/role state, the sign-in flow.

**Comparable baseline.** None source-grounded (docs mention Discord-style invite links: reusable, 7-day or never-expiring, revocable).

**Stack.** TypeScript; Vue 3.5 SPA (`src/`); Nitro 3.0 RC API via the nitro/vite plugin (`vite.config.ts:9-26`); Better Auth 1.7.29; Drizzle 0.45 + pg on Postgres (Neon on Vercel); Zod 4 contracts in `shared/contracts`. No vercel.json; Vercel deployment and env scoping are not visible in source. **Local execution is blocked this run:** `node_modules/` is absent and the skill forbids installing/fetching dependencies, so all checks are source-only; Better Auth's own source is not available locally.

**Entry surfaces.**
- `server/api/auth/[...].ts`: allowlist `sign-in/social|callback/[a-z]+|get-session|sign-out`, else 404; handed to Better Auth (config `server/auth/auth.ts`). `server/api/auth/test-sign-in.post.ts`: anonymous synthetic-user session, gated by `isTestModeEnabled` (`AUTH_TEST_MODE==='1' && NODE_ENV!=='production' && !VERCEL_ENV`, auth.ts:32).
- `server/api/v1/**`: health, health/db (public), access, bootstrap, me/preferences, matches (+[id] get/patch/delete), decks (+[id] patch/delete), archetypes (+[id] patch, merge), invites (+preview, [id] delete), join, members (+[id] patch), reports/{summary,matchups,players}, sign-in-error (constant redirect).
- SPA: `/join#token` fragment (`src/pages/JoinPage.vue`), `?next=` via `safeNextPath` (`src/router/guards.ts:5-9`) also used as OAuth callbackURL (`src/pages/LoginPage.vue:54`); sessionStorage/localStorage (`src/lib/auth.ts`, `src/lib/storage.ts`); no v-html.
- CLI/env/CI: `server/cli/*`, `db/seed/*` (guarded), `.github/workflows/checks.yml` (push/pull_request, contents:read, actions pinned by tag).

**Important paths.**
- Session → `requireViewer` (`server/utils/viewer.ts`) → `resolveMembership` per request (team, role from DB, never client).
- Mutations under /api/v1 pass `same-origin-middleware` (Origin == BETTER_AUTH_URL origin, else `Sec-Fetch-Site: same-origin`; fails closed). /api/auth/** relies on Better Auth's origin check (trustedOrigins unset → baseURL).
- Body parsing `server/utils/validate.ts:54-75` (JSON only, 16 KiB cap; 1 KiB for join/preview).
- Invites: 32-byte token, sha256 stored (`server/services/invites.ts:60-67`); preview → `checkInvite` (`server/services/access.ts:41-69`, creator must be active and able to invite; FOR SHARE) → sets HMAC `mt_join` cookie (`server/utils/join-state.ts`, inviteId.iat.HMAC with BETTER_AUTH_SECRET, 10 min, path /api/v1/join) → OAuth → `POST /join` (body token or cookie) → `redeemInvite` inserts `member`, onConflictDoNothing.
- Members: `server/services/members.ts` role change/removal/restore, last-admin guard (`server/policies/permissions.ts:47-55`) under FOR UPDATE; removal deletes sessions and revokes the target's invites.
- Matches/decks: own-only writes via `lockOwnMatch`/`lockOwnDeck` (team scope then owner); idempotency keyed by actor+op+key with stored response (`server/services/matches.ts:88-215`); version check on PATCH.
- Archetypes: any member creates; admin rename/merge with team and canonical checks (`server/services/archetypes.ts`).
- Reports/list: `server/db/queries/filtered-matches.ts` team predicate; cursor parameterized (`server/services/match-list.ts:64`).

**Trust boundaries and strongest controls.** anonymous→session (Better Auth OAuth, allowlisted routes; test-sign-in env gate); session→team (DB membership per request); member→admin (`permissions.ts` + in-transaction re-check); member→other member's records (owner check in lock helpers); team→team (teamId predicates and composite FKs); cross-site→mutation (same-origin middleware, SameSite=Lax cookies); invite holder→membership (token hash lookup, creator role/status re-check, member role only).

**Prior coverage.** First run: no `claude/security-audit-runs` branch, no prior ledger or findings. Daily diff reviews through 2082f30 reported 0 confirmed; open questions (#107): DB TLS (`server/db/client.ts`), BETTER_AUTH_URL set in prod/preview.

**Companion selection.** WEB-PROTOCOL-AND-AUTH (browser-session, federated identity: cookie auth, OAuth, CSRF-like same-origin control); DATA-ISOLATION-AND-LIFECYCLE (tenant isolation, derived data, deletion/revocation: multi-team rows, idempotency copies, member removal); CLIENT-SIDE (UI-redress/navigation, browser storage: next-path redirect, join fragment); SUPPLY-CHAIN-AND-RELEASE (dependency/build input, CI). Excluded: CLOUD-AND-DEPLOYMENT (no IaC or deployment config in repo; deployment facts become needs_validation), RESOURCE-EXHAUSTION (no shared-availability boundary beyond per-request caps; live stress forbidden), AI-AND-LLM, DESKTOP-MOBILE, MEMORY-SAFETY, PROTOCOLS-RPC (no such surfaces).

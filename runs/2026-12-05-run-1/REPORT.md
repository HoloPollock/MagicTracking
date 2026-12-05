# Security audit: MagicTracking, 2026-12-05, run 1

## 1. Run facts
- **Profile:** `quick` (one hunter wave plus one final coverage critic). **This is a partial pass.**
- **Scope:** whole repository.
- **Source:** `origin/main` 926451c, clean worktree.
- **Budget:** 25 agent invocations. 11 were spent: 4 reconnaissance, 6 hunters and 1 final critic. No candidate needed a verifier.
- **Execution:** sandboxed, source and local only, and in practice **source-only**. `node_modules/` was absent and the skill forbids installing or fetching dependencies, so no target code, test or build ran. Better Auth's own source (1.7.29) was not available to read.
- **Prior runs:** none. This is the first run, and the `claude/security-audit-runs` branch did not exist. There was no prior coverage ledger or findings file. There were no carried confirmations or changed-source revalidations.
- **Deferred coverage:** the final critic found 2 gaps, which are deferred under `quick_profile_final_critic`:
  - pre-access and deck-list reads: `GET /api/v1/access` and `GET /api/v1/decks`;
  - the shared request pipeline and SQL migrations: `server/utils/validate.ts`, the error and request-id utilities, the middleware registration in `vite.config.ts`, and `db/migrations/*.sql` compared with the schema.
- **Out of scope:** nothing.
- **Deployment and live surfaces:** not probed.

## 2. Posture
Authorization is consistently server-derived. Each request re-reads the active membership from the database, and every read and write is team-scoped with composite foreign keys behind it. Owner-only writes lock and check the row in the same transaction. Admin actions re-check the role under row locks. Invites are 256-bit tokens, stored hashed and re-validated against the creator's current role. No reachable boundary violation was found in the reviewed units.

## 3. Confirmed findings
None.

## 4. Confirmed finding details
None.

## 5. NEEDS VALIDATION
None from this run. Two deployment questions remain open in issue #107 (`db-client-tls` and `better-auth-url-prod`). They come from earlier daily reviews and were not re-raised as records here.

## 6. Hardening notes (not findings) and positive patterns
**Auth and login**
- `isTestModeEnabled` depends on `NODE_ENV` or `VERCEL_ENV`. A non-Vercel host with `NODE_ENV` unset and `AUTH_TEST_MODE=1` would allow anonymous session minting. Also requiring a localhost `BETTER_AUTH_URL` would close that.
- `/api/auth/**` sits outside the same-origin middleware. Login-CSRF protection on `sign-in/social` and `sign-out` therefore relies on Better Auth's origin and state checks, which could not be verified locally. Also, `trustedOrigins` is unset, so `callbackURL` validation relies on `BETTER_AUTH_URL` being set (#107).

**Invites and join**
- `redeemInvite` lets an active member of one team gain a second, unreachable membership in another team.
- The final UPDATE in `revokeInvite` filters only by id. Adding the team would be defence in depth.
- The join-state cookie reuses `BETTER_AUTH_SECRET`, with a domain prefix.

**Matches and archetypes**
- A merged alias archetype is accepted as an opponent or deck archetype. This is a data-quality issue within one team.
- An idempotency replay can return a pre-edit snapshot, but only to the same principal. Retention is tracked in #108 item 1.

**Reads**
- In `match-list.ts`, the game-row query relies on an earlier team-scoped query. A team join would remove that ordering dependency.
- `bootstrap.get.ts` duplicates the viewer lookup.

**CI and database**
- Actions are pinned by tag, not SHA. The risk is low because the workflow has `contents:read` and no secrets.
- `server/db/client.ts` has no explicit TLS option (#107).

**Client**
- A signed-in user opening `/login?next=/login` gets a client-side navigation loop that affects only that user.

**Positive patterns**
- strict Zod objects with no client-supplied team, player or format;
- the `/api/auth` route allowlist;
- the fail-closed same-origin check;
- a constant sign-in error redirect;
- only provider-verified emails are hashed;
- tokens, IP addresses and user agents are blanked;
- the last-admin guard runs under `FOR UPDATE`;
- sessions are deleted when a member is removed.

## 7. Coverage
- 12 units: 10 `covered`, 0 `candidate`, 0 `blocked`, 2 `deferred`.
- Excluded companions: cloud and deployment (no infrastructure-as-code in the repo), resource exhaustion (live stress is forbidden; only per-request caps are visible), AI, desktop and mobile, memory safety, and RPC (no such surfaces).
- Final critic: 2 missing units accepted and deferred, and no reassignments. No clean-coverage claim is made.

# Security audit run 3 (2026-12-19), MagicTracking

## 1. Run facts

- **Profile:** `quick`, full repository scope. This is a **partial pass**: one hunter wave and one final critic, with coarse units. It does not exhaust the target.
- **Source ref:** `origin/main` f7657d3, clean tree.
- **Budget:** 25 agent invocations planned, 21 spent: 4 reconnaissance, 14 hunters, 1 final critic, 2 verifiers.
- **Execution:** sandboxed source-and-local-only policy. Local execution was unavailable (`node_modules/` absent and installing forbidden; read-only mounts and disk/memory limits unproven), so every check is a source review. No deployment, provider, or live URL was contacted.
- **Prior runs used:** run 1 (926451c) and run 2 (7b01cf6), both quick with 0 confirmed findings.
  - No carried same-source confirmations.
  - Changed-source revalidation: run 2's `needs_validation` lead `ci-neon-key-dispatch-workflows-lack-main-ref-guard` was re-derived from current source (two of its workflows changed) and re-verified.
  - Run 2's three deferred units (archetype and invite routes; health, sign-in-error and preferences; SPA join fragment and headers) were all covered this run.
  - Everything else is changed-source work, because the API moved under `teams/[teamId]` for multi-team.
- **Deferred (not covered) this run**, all added by the final critic:
- **Operator and agent shell scripts**: Only pr-rules.sh, webkit-shots.mjs, red-before-green.sh and check-workflow-inputs.sh were reviewed. prune-preview-branches.sh deletes Neon branches by name match with an operator key; the other scripts are unexamined.
- **OAuth redirect target and callback flow**: The client unit left the server-side callbackURL check to the auth unit, whose checks do not mention callbackURL or trustedOrigins; auth.ts sets none. Server-side handling of a caller-supplied callbackURL on sign-in/social is unexamined (Better Auth source is not available locally).
- **Database client TLS and seed guard**: No unit lists tls.ts, client.ts or the db/seed files in reviewed_paths. The sslmode rewrite, the seed host and SEED_TARGET guard, and the seed steps in secret-bearing workflows were not reviewed this run.
- **Out of scope:** none declared. Better Auth's own source is not available locally, so its internal origin, state and callback checks were not read.

## 2. Posture summary

No confirmed vulnerability. Twelve units were covered from source with no boundary failure found. Tenant isolation holds through a per-request membership resolve in both the path middleware and every handler, team predicates in every query, and composite foreign keys. Role, removal, leave, erase and purge paths keep the last-admin rule under row locks. One lead remains unconfirmed because the deciding control is a hosted GitHub setting.

## 3. Confirmed findings

None.

## 4. Confirmed finding detail

None.

## 5. NEEDS VALIDATION

| Lead | Repository trace | Exact blocker | Bounded local next step | Owner-observed check |
|---|---|---|---|---|
| `ci-neon-key-dispatch-workflows-lack-main-ref-guard`: Neon-key dispatch workflows lack an in-file main ref guard | `.github/workflows/set-flag.yml:8` → `.github/workflows/set-flag.yml:56` → `.github/workflows/set-flag.yml:70` → `.github/workflows/set-flag.yml:95`; also `migrate.yml:39`, `bootstrap-admin.yml:45`; compare `erase-member.yml:42`, `neon-integration.yml:22` | GitHub environment deployment-branch policies for production and preview-dev, and whether NEON_API_KEY exists only as an environment secret rather than a repository or organization secret, are hosted settings not visible in source. The owner observation of 2026-12-08 says both allow only main; it cannot be re-observed here and no local execution is available. | none (source-only) | Owner checks Settings > Environments for production and preview-dev: Deployment branches must be Selected branches with only main (no wildcard patterns), and NEON_API_KEY must exist only as an environment secret, not a repository or organization secret. Read-only settings inspection only; do not dispatch any workflow from a non-main branch. If the policy is not main-only, add if: github.ref == 'refs/heads/main' to the jobs in migrate.yml, bootstrap-admin.yml and set-flag.yml, matching erase-member.yml. |

This lead has no severity and is not a confirmed vulnerability. An owner observation recorded on 2026-12-08 says both environments allow only `main` and the key is an environment-only secret; if that still holds, the boundary holds through hosted configuration.

## 6. Hardening notes and positive patterns

Hardening notes (not findings):

- (Public-repo PR workflows) webkit.yml workflow_dispatch case glob design/mockups/*.html lets * match / and .., so design/mockups/../../x.html would pass the allowlist; dispatchers need write access and no secrets are present, so it is hardening only.
- (Public-repo PR workflows) qa-dispatch.yml relies on the routines environment being restricted to main (hosted setting); consider confirming it in the repo settings.
- (Public-repo PR workflows) Actions are pinned by tag, not SHA (checkout@v7, setup-bun@v2, upload-artifact@v4); no secrets are present in the PR workflows, so this is low risk.
- (Privileged database workflows) Add if: github.ref == 'refs/heads/main' to migrate.yml (dispatch), bootstrap-admin.yml and set-flag.yml jobs to match erase-member and neon-integration.
- (Privileged database workflows) migrate.yml and set-flag.yml append DATABASE_URL to GITHUB_ENV, so all later steps incl. bun install lifecycle code see it; scope per step where possible.
- (Sign-in, session and test-mode routes) Same-origin middleware does not cover /api/auth; CSRF on sign-out and sign-in/social relies on Better Auth's own origin check and SameSite=Lax, which cannot be read locally. Add a regression test that a cross-origin POST to /api/auth/sign-out is rejected.
- (Sign-in, session and test-mode routes) The test-mode gate depends on VERCEL_ENV being set by the host; consider also requiring a non-https BETTER_AUTH_URL.
- (Scheduled purge) purge.ts deletes non-canonical archetypes in one statement; if merges can ever chain deeper than one level, per-row RESTRICT could fail the team purge (counted as emptiedTeamFailures, retried daily). Confirm merge flattens canonicalId.
- (Scheduled purge) Stale team.emptied_at after a racing join is not cleared; safe today only because purge re-checks active members under the team lock.
- (Public health and sign-in-error routes, member preferences) member_preference deck FK enforces only same-team; same-owner is enforced in the service and bootstrap filter, which is sufficient today.
- (Invite preview and join) mt_join cookie is not bound to a user or session; a different account signing in on the same browser within 600 s redeems the pending invite. Same-browser only and low impact; optionally bind a hash of the user id at join time or clear the cookie on sign-out.
- (Invite preview and join) Cookie replay is not one-time: the signed cookie can be replayed within 600 s if exfiltrated, but it is httpOnly and path-scoped, and the invite is revalidated each time.
- (Archetype and invite management routes) revokeInvite's UPDATE filters only by invite.id, not teamId; safe now because the preceding team-scoped SELECT gates it, but adding teamId would be defense in depth.
- (Archetype and invite management routes) POST /archetypes lets any member create unlimited archetypes per team; this is by design (canCreateArchetype) and is availability-only.
- (Match, deck and report routes) Cursor is not bound to filters or viewer, but it only narrows a team-scoped query, so there is no impact.
- (Match, deck and report routes) idempotency_record is scoped by actor membership id; confirm a FK/cascade exists so erased-member rows are purged (not reviewed, lifecycle unit).
- (Roster management and operator CLIs) An admin can restore a member who voluntarily left via DELETE /me, since leave and removal both write status removed with no distinguishing marker. This is low impact because the member rejoins as plain member and can leave again.
- (Roster management and operator CLIs) first-admin refuses once any membership exists. Under multi-team this means bootstrap is permanently blocked after the first team, which is an availability or operations note and not a security issue.
- (Team create, list and leave) createTeam counts only active created teams, so create then leave cycles add unbounded emptied team rows until the 30-day purge. Availability only, and rate limits are deployment-level.
- (Team create, list and leave) POST /teams has the flag gate before body parsing, which is fine. GET /teams is not flag-gated, which is intended.
- (Feature flags) POST /join and bootstrap are not flag-gated, so with multiTeam off a user holding a valid invite can hold a second team membership while DELETE me returns 404 (leave blocked). This follows the documented design and crosses no boundary.
- (Feature flags) test-flag.get.ts resolves membership from a query teamId outside team-path middleware; it is test-mode gated and owned by a peer unit.
- (Team path resolution for every team route) Middleware skips teams//... (empty segment); safe only because every handler re-resolves membership. Handler-level resolve is load-bearing; the middleware is not a sole control.
- (Team path resolution for every team route) Nitro/rou3 decoding of params was not verified locally (no node_modules); both parsers feed isPathId, so any divergence fails closed.
- (SPA join fragment, navigation, storage and header claims) vercel.json CSP has style-src 'self' only, so any inline style attributes or injected style tags would be blocked. Not a security issue; confirm the build output is free of them.
- (SPA join fragment, navigation, storage and header claims) vercel.json sets no HSTS or COOP header. HSTS may come from the platform, so it is deployment-owned and unverified from source.
- (SPA join fragment, navigation, storage and header claims) The legacy /join/:legacy redirect keeps the original path in the initial request line and in server logs, because the token travels in the path for old-format links. Only pre-#159 links are affected, and the token is dropped unread client-side.
- (Request pipeline: same-origin, body validation, error handling, logging, schema constraints) Content-Length parsing in readLimitedText: a non-numeric header gives NaN and skips the early reject; the streamed cap still enforces the limit, so no impact.
- (Request pipeline: same-origin, body validation, error handling, logging, schema constraints) Logged path includes the teamId UUID; it is an identifier, not a secret.

Positive source patterns:

- Membership is read from the database on every request, in the middleware and again in each handler; a malformed, unknown or foreign team id returns the same 404.
- Every team route scopes by the server-resolved team, never by a body or query id; migration 0008 adds composite foreign keys as a second layer.
- Mutations under `/api/v1` fail closed without a matching Origin; bodies are JSON-only and size-capped; errors and logs carry codes, never values.
- Invites store only a hash, re-check the creator's live authority at redeem time, and only ever grant the `member` role.
- The cron endpoint fails closed when its secret is unset and compares digests in constant time; the purge re-checks for active members under the team lock before deleting.
- Test-only routes need three environment conditions and return 404 otherwise.

## 7. Coverage summary

Ledger: 12 covered, 2 candidate (both independently decided), 0 blocked, 3 deferred.

| Surface | Status | Owner | Prior status |
|---|---|---|---|
| Public-repo PR workflows | covered | hunt-cipr | prior_covered_changed_source |
| Privileged database workflows | candidate | hunt-ciops | prior_needs_validation |
| Operator and agent shell scripts | deferred | - | new |
| Sign-in, session and test-mode routes | covered | hunt-auth | prior_covered_changed_source |
| Scheduled purge | covered | hunt-cron | prior_covered_changed_source |
| Public health and sign-in-error routes, member preferences | covered | hunt-public | prior_deferred |
| Invite preview and join | covered | hunt-join | prior_covered_changed_source |
| Archetype and invite management routes | covered | hunt-archinv | prior_deferred |
| Match, deck and report routes | covered | hunt-matches | prior_covered_changed_source |
| Roster management and operator CLIs | covered | hunt-members | prior_covered_changed_source |
| Team create, list and leave | candidate | hunt-teams | new |
| OAuth redirect target and callback flow | deferred | - | new |
| Database client TLS and seed guard | deferred | - | new |
| Feature flags | covered | hunt-flags | prior_covered_changed_source |
| Team path resolution for every team route | covered | hunt-teampath | new |
| SPA join fragment, navigation, storage and header claims | covered | hunt-client | prior_deferred |
| Request pipeline: same-origin, body validation, error handling, logging, schema constraints | covered | hunt-pipeline | prior_covered_changed_source |

- Candidate `ci-neon-key-dispatch-workflows-lack-main-ref-guard`: verifier `ver-ciops` kept it as `needs_validation`.
- Candidate `teams-leave-sole-admin-races-join-adminless-team`: verifier `ver-teams` rejected it. The membership insert locks the team row through its foreign key, which conflicts with the leave's lock, so the claimed interleaving cannot occur. It is recorded only so a later run does not repeat the claim without new evidence.
- Final critic (`crit-final`): 3 missing units accepted and deferred with reason `quick_profile_final_critic`; no reassignments; no prior lead resolved from source.
- Both validators pass (`validate-findings.cjs`, `validate-coverage-ledger.cjs`).

# Security audit run 4 (2026-12-26), MagicTracking

## 1. Run facts

- **Profile:** `quick`, full repository scope. This is a **partial pass**: one hunter wave and one final critic, with coarse units. It does not exhaust the target.
- **Source ref:** `origin/main` 6ab5406, clean tree.
- **Budget:** 25 agent invocations allowed, 18 spent: 4 reconnaissance, 11 hunters, 1 final critic, 2 verifiers.
- **Execution:** sandboxed source-and-local-only policy. Local execution was unavailable (`node_modules/` absent and installing forbidden; the combined sandbox was not proven), so **every check is a source review and nothing was run**. No deployment, provider or live URL was contacted.
- **Prior runs used:** runs 1 to 3, all quick with 0 confirmed findings, so there were no carried confirmations. Every surface run 3 covered was treated as changed source and reviewed again. The three units run 3 deferred (OAuth `callbackURL`, database TLS and seed guard, operator scripts) are now covered.
- **Prior leads closed in source:**
  - `ci-neon-key-dispatch-workflows-lack-main-ref-guard`: every job that holds the Neon key now has an in-file `main` guard. The environment branch policy behind it is owner-attested, not source-visible.
  - `admin-write-role-read-before-body`: match, deck, archetype, invite, season and timezone writes read the caller's membership again inside their transaction (#728 and follow-ups).
- **Out of scope:** none declared. Better Auth's source is not available locally, so its handling of `callbackURL`, OAuth state and the sign-out response was not read.

### Deferred, added by the final critic

- **Agent review and intake sessions: QA checkout, install, tests and red-before-green on PR-head code, then merge; agents reading PR and issue text.** hunt-dbops reported this as uncovered and no ledger unit addresses it. agents/qa.md runs PR code and is the only agent that merges. Check who can put a PR or text into these queues, including after the collaborators-only limit lapses on 2027-01-11, and what the session holds.
- **Production database restore and application rollback after erasure, removal, invite revocation, role change or purge.** No ledger unit selects the export, backup, restore and migration block. The restore steps searched in RUNBOOK.md show nothing that re-applies erasures, removals or revocations afterwards.

## 2. Posture summary

No confirmed vulnerability. Team isolation holds in source: the middleware resolves the caller's membership of the path team on every request, handlers refuse to run without it, every query keeps a team predicate, and composite foreign keys back it. Two session-handling leads remain unconfirmed because nothing could be run here; both have small fixes and an exact local test.

## 3. Confirmed findings

None.

## 4. NEEDS VALIDATION

These are leads, not confirmed vulnerabilities, and have no severity.

| Lead | Trace | Exact blocker | Bounded local step | Owner-observed check |
|---|---|---|---|---|
| `client-sign-out-failure-reported-as-signed-out`: A failed sign-out looks successful while the session stays valid | `src/components/AppShell.vue:35` → `src/lib/auth.ts:24` → `src/composables/useSession.ts:160` → `src/composables/useSession.ts:161` | The surviving session after a failed sign-out has not been observed: local execution of target code is unavailable (node_modules absent, sandbox unproven). Better Auth's source is also unavailable, so it is unknown whether a 5xx from its sign-out handler still expires the cookie. | With a dummy user in a local test-mode app, make POST /api/auth/sign-out answer 429 in a browser test (and separately abort it), press Sign out, then remove the interception and open /. Expected if the claim holds: the sign-in page appears first, then the dummy user's team opens without signing in. | Owner check on a preview with a test account: block the sign-out request in browser devtools, press Sign out, unblock, open /, and see whether the session is still there. |
| `server/services/members.ts:updateMember:repeat-removal-deletes-former-member-sessions`: Team admin can sign out a former member again by re-sending the removal | `server/api/v1/teams/[teamId]/members/[id].patch.ts:11` → `server/services/members.ts:108` → `server/services/members.ts:128` | The session deletion on a repeat removal has not been observed: local execution of target code is unavailable (node_modules absent, and the required OS sandbox with read-only target and resource limits is unproven). Source shows no other guard on the path. | With dummy tenants in the integration test database: user S belongs only to team A and leaves (leaveTeam) or is removed by admin A. Insert one new session row for S. Call updateMember(db, adminA, S_membershipId, {status:'removed'}) and count S's sessions. The intended count is 1; current source predicts 0. After a fix that deletes sessions only when isActive is true, expect 1, and the first removal of an active member with no other team must still leave 0. | none |

## 5. Hardening notes (not findings)

- (Public-repo PR workflows) qa-dispatch.yml dedup lists all runs of qa-dispatch.yml without event=workflow_run. A fork PR that adds a pull_request trigger and a matching run-name to that file could, if GitHub runs it (approval and interaction limits are hosted), create a successful look-alike run that skips an immediate QA start within 5 minutes. No secret, token or merge authority is reached and QA's schedule is the backstop. Add ?event=workflow_run to the query.
- (Public-repo PR workflows) start-role.sh read_handoff runs inside a while condition, so a failed gh api call is read as 'ended' and may start a second shift; fail the job instead.
- (Public-repo PR workflows) The start job exposes all four *_ROUTINE_TOKEN secrets to one step; only the selected role's token is needed.
- (Public-repo PR workflows) Actions are pinned by mutable tag (checkout@v7, setup-node@v7, setup-bun@v2, upload-artifact@v4), including in jobs with secrets; pin by commit SHA.
- (Public-repo PR workflows) Owner check (hosted, not source-visible): the routines environment must allow deployment only from main, or a same-repo branch workflow could name it.
- (Privileged database workflows) erase-member.yml selects the membership by (team.name, display_name), and neither is unique (server/db/schema/team.ts). Another member, or any signed-in user who creates a same-named team with that display name, makes the workflow find 2 and refuse. It fails closed, and an operator with DATABASE_URL can still run the CLI by id. Consider an optional membership_id input for this case.
- (Privileged database workflows) erase-member.yml publishes the affected team's win/loss/draw totals and the membership id in the public run log and step summary until the run is deleted. Printing only the unchanged yes/no would be enough.
- (Privileged database workflows) Secret-holding jobs run mutable tags (actions/checkout@v7, actions/setup-node@v7, oven-sh/setup-bun@v2) and `npm install -g neon@9.12.0` without a lockfile for its dependencies. Pin actions to commit SHAs and lock the neon CLI.
- (Privileged database workflows) erase-member.yml and neon-integration.yml set NEON_API_KEY at job level, so dependency install steps can read it. Scope it to the steps that call neon, as migrate.yml does.
- (Privileged database workflows) Not verified (node_modules absent): whether a failing `drizzle-kit migrate` prints Postgres error detail, which can contain row values, into the public log. Only the full connection string is masked, not the host or user that psql connection errors can show.
- (Privileged database workflows) bootstrap-admin.yml passes the names as arguments to `bun run`, which echoes the command line. If bun escapes special characters, the echoed form may not match the mask. Calling `bun server/cli/first-admin.run.ts` directly, as the other workflows do, avoids the echo.
- (Operator and agent shell scripts) scripts/ops/prune-preview-branches.sh: offset pagination of GitHub branches can skip a live branch if another is deleted between pages, and `neon branches delete` inherits the while-read loop's stdin (add </dev/null). Effect is limited to synthetic preview branches.
- (Operator and agent shell scripts) .github/workflows/erase-member.yml: DB_HOST is not add-masked, so the rehearsal branch's Neon hostname can appear in public run logs (step env headers and the seed's 'Seeding ... into <host>' line). A hostname is not a credential; mask it as migrate.yml does.
- (Operator and agent shell scripts) server/db/tls.ts: a DATABASE_URL with no sslmode or sslmode=disable/no-verify is left as written; failing startup on a non-local host without verification would remove the reliance on deployment configuration.
- (Operator and agent shell scripts) scripts/ops/check-log-retention.sh: bunx vercel@68.2.0 pins only the top package; its transitive dependencies resolve outside bun.lock in a session that holds Vercel API access.
- (Sign-in, session and test-mode routes) sign-in/social accepts a client-supplied provider idToken (server/api/auth/[...].ts:10 admits the whole body), a second sign-in path the SPA never uses that skips the state cookie. If Better Auth 1.7.29 supports disableIdTokenSignIn on the Google provider, set it (the integration tests that use this path would need another stub).
- (Sign-in, session and test-mode routes) get-session returns the session token in its JSON body, which defeats HttpOnly if script injection ever appears; the SPA does not call it, so it could be dropped from the allowlist (the integration test at tests/integration/server.test.ts:192 uses it).
- (Sign-in, session and test-mode routes) createAuth does not require BETTER_AUTH_SECRET or BETTER_AUTH_URL; it relies on library defaults when unset. Failing fast in deployments would make that explicit.
- (Scheduled purge) updateMember (server/services/members.ts:73) does not lock the team row. A sole admin who restores a member and leaves concurrently can pass leaveTeam's READ COMMITTED active-member read (server/services/teams.ts:104-129) without seeing the restored row: the team ends with an active 'member', no admin, and emptied_at set. The purge still refuses it (notExists active) and a later leave resets emptied_at, and it takes that admin's own two requests, so no boundary is crossed. Fix: lockTeam(tx, teamId, 'no key update') at the start of updateMember, with a concurrency test.
- (Invite preview and join) server/services/access.ts:44: the unauthenticated preview runs the same SELECT ... FOR SHARE (team, creator membership, invite) as join, outside a transaction, also for revoked or expired links. Take the lock only inside redeemInvite so a token holder cannot contend with leave, removal or merge (availability effect not demonstrated).
- (Invite preview and join) A removed member who still holds a live link made by someone else can join as a new member from a different provider account. This follows from reusable bearer links and no account linking; the removal UI could prompt an admin to revoke team links.
- (Invite preview and join) server/api/v1/invites/preview.post.ts:24: a non-valid preview leaves an earlier mt_join cookie in place for up to 600 s; clearing it would avoid a later body-less join redeeming the earlier invite. Sign-out also leaves it.
- (Match, deck and report routes) db/migrations/0010_match_details.sql adds platform, play_context and play_draw with no CHECK constraint; only the Zod contract limits their values, unlike outcome and entry_mode.
- (Match, deck and report routes) server/services/match-list.ts: the cursor regex accepts any two-digit UTC offset, but only SQLSTATE 22007/22008 map to 422; an out-of-range offset (probably 22009, not run here) would return 500. Robustness only.
- (Match, deck and report routes) server/services/matches.ts createMatch: the replay branch returns before recheckMembership. No security effect today, but moving the recheck above claimKey would make it match createDeck.
- (Roster management and operator CLIs) updateMember restore takes no team lock: a sole active admin who restores a removed member while concurrently leaving (or being erased) can have leaveTeam's membership SELECT miss the newly active row, leaving that member in an adminless team with emptied_at set. Self-triggered by the only admin, so not reported as a finding; calling lockTeam(tx, teamId, 'no key update') first in updateMember would serialize it.
- (Roster management and operator CLIs) docs/security/THREAT_MODEL.md:26 says roster changes re-check under FOR UPDATE; the code now uses FOR NO KEY UPDATE.
- (Roster management and operator CLIs) Idempotency responses keep the actor's display name for up to 24 hours after erasure; no one else can replay them.
- (Roster management and operator CLIs) The erase-member workflow selects by team name and display name, neither unique; a duplicate makes it refuse (fail closed), leaving the operator to use the CLI by id.
- (Season and team timezone routes) server/services/seasons.ts: the season UPDATE and DELETE filter by id only; they rely on the preceding team-scoped read under the team lock. Adding eq(season.teamId, viewer.teamId) would keep the tenant bound in the write itself. Not exploitable as written.
- (Team path resolution for every team route) server/db/client.ts: the pg Pool has no 'error' listener, so an idle-connection failure becomes an uncaught exception printed outside serverLog. Add pool.on('error') that logs class and code only. What the runtime would print is not verifiable here (pg is not installed).
- (Team path resolution for every team route) server/auth/auth.ts:134: the Better Auth logger forwards the library's message string as is; the redaction test covers known paths only. Recheck on each better-auth upgrade.
- (Team path resolution for every team route) tests/unit/server/api/route-scope.test.ts: add an assertion that each route under teams/[teamId] calls requireViewer (matches.post excepted), so a new handler cannot skip it.
- (SPA join fragment, navigation, storage and header claims) JoinPage returning from the provider names the team from sessionStorage while the server redeems whichever invite the mt_join cookie holds; a second invite previewed in another tab can make the two differ. The welcome alert shows the real team.
- (SPA join fragment, navigation, storage and header claims) A rememberDeck or rememberDetails call from a save that resolves after sign-out can rewrite a membership-scoped localStorage key (opaque ids and enums only).
- (SPA join fragment, navigation, storage and header claims) sessionStorage mt:sign-in-provider and mt:joining-team are not removed by clearPrivateState (tab-scoped, no secret).

## 6. Positive source patterns

- Write transactions lock the team first, then re-read the caller's membership, so a role or access lost mid-request stops the write.
- Public pull request workflows hold no secrets. The agent-start workflow acts only on the owner account's issue events or a failed `main` release, and sends fixed text.
- Invite tokens are stored only as hashes, joining creates only the `member` role, and removed members are never reactivated.
- Seed and production workflows need an explicit target or a typed confirmation.

## 7. Coverage summary

21 units: 17 covered, 2 candidate, 0 blocked, 2 deferred. The final critic proposed 2 more units and no reassignments, so this run makes no clean-coverage claim.

| Unit | Status |
|---|---|
| Public-repo PR workflows | covered |
| Privileged database workflows | covered |
| Agent start workflow | covered |
| Agent review and intake sessions: QA checkout, install, tests and red-before-green on PR-head code, then merge; agents reading PR and issue text | deferred |
| Production database restore and application rollback after erasure, removal, invite revocation, role change or purge | deferred |
| Operator and agent shell scripts | covered |
| Sign-in, session and test-mode routes | covered |
| Scheduled purge | covered |
| Public health and sign-in-error routes, member preferences | covered |
| Invite preview and join | covered |
| Archetype and invite management routes | covered |
| Match, deck and report routes | covered |
| Roster management and operator CLIs | candidate |
| Season and team timezone routes | covered |
| Team create, list and leave | covered |
| OAuth redirect target and callback flow | covered |
| Database client TLS and seed guard | covered |
| Feature flags | covered |
| Team path resolution for every team route | covered |
| SPA join fragment, navigation, storage and header claims | candidate |
| Request pipeline: same-origin, body validation, error handling, logging, schema constraints | covered |

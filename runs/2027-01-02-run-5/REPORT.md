# Security audit run 5 (2027-01-02), MagicTracking

## 1. Run facts

- **Profile:** `quick`, full repository scope. This is a **partial pass**: one hunter wave and one final critic, with coarse units. It does not exhaust the target.
- **Source ref:** `origin/main` e74a98b, clean tree.
- **Budget:** 25 agent invocations allowed, 16 spent: 4 reconnaissance, 10 hunters, 1 final critic, 1 verifier.
- **Execution:** source reading only. Nothing from the project was run: `node_modules` is absent (installing is not allowed) and the full sandbox was not proven. No deployment was contacted.
- **Prior runs:** runs 1-4 were read. No confirmed finding was carried. Run 4's two open leads were revalidated as fixed in source: `server/services/members.ts:updateMember:repeat-removal-deletes-former-member-sessions` (#814) and `client-sign-out-failure-reported-as-signed-out` (#833). Run 4's two deferred units (agent sessions, production restore) were reviewed for the first time.
- **Deferred or out of scope:** none. One unit is blocked (section 7).

## 2. Posture summary

No confirmed vulnerability. Since run 4 the only server change is the member-management fix, and it holds in source, including its lock order. Team isolation, role re-checks inside write transactions, invites and the privileged workflows showed no invariant failure.

## 3. Confirmed findings

None.

## 4. NEEDS VALIDATION

None. See the blocked unit in section 7.

## 5. Hardening notes (not findings)

These come from source reading and were not run. Some cite behaviour of hosted services that source cannot show.

- migrate.yml:137-139: a manual Migrate database run creates a skipped production-release check on the same main commit (the job is push-only), despite the comment that it must never be skipped. If Vercel Deployment Checks treats the newest skipped check as passing, a routine target=dev run during a held release (RUNBOOK 'Re-seed') could promote code ahead of its production migration. Not observable from source. Owner check: confirm how Vercel treats a skipped check; safer, give dispatch runs no job of that name that can report skipped, or make it fail while anything is pending.
- migrate.yml:22-25,103: the production dispatch confirm text names no commit or migration. It applies every pending migration on main at run time, including one merged after the owner approved a different one. Take the expected pending tags as an input and refuse on mismatch.
- scripts/agents/pr-rules.sh:33-34: the owner-only check uses `git diff --name-only`, so a rename out of agents/ or .github/ lists only the new path, and a non-ASCII file name is printed quoted and does not match `^(agents/|\.github/|...)`. Use `git -c core.quotePath=false diff --name-only --no-renames`.
- rules.yml:116: the check runs the PR head's copy of pr-rules.sh, so a lane PR can change the script and pass. QA's written rule still applies; run the base revision's script (`git show $BASE_SHA:scripts/agents/pr-rules.sh`) to make the check meaningful.
- erase-member.yml:128: `bun ... | tee` runs without pipefail, so a failed erasure leaves the Erase step green. Parent check: the After step still fails the run when the row is not 'Former member | removed'. Cosmetic.
- migrate.yml:151-184: production-release writes the production DATABASE_URL to GITHUB_ENV before `bun install`, so dependency install steps can read it. Install first, or set the URL only on the migrate step.
- agents/qa.md:155: pass sha=<tested head> to the merge call, so a head that moved after testing is refused.
- Further notes on how agent sessions treat outside PRs and text are held for the owner and not recorded here (public branch).
- agents/security-auditor.md: the fix-first hold covers only confirmed findings; needs_validation traces are published before a fix.
- scripts/agents/pr-rules.sh checks owner-only paths only for claude/<lane> branches and runs from the PR head in CI.
- scripts/ops/check-no-tracking.sh:72 reads only the first Content-Security-Policy header in vercel.json.
- docs/ops/RUNBOOK.md 'Restoring production' (line 160): add post-restore steps to run before the app serves traffic again: delete all session rows; revoke all invite links; compare with the pre-restore state and re-apply removals, role changes, erasures (membership.user_id null, 'Former member'), flag changes and team purges made after the restore point. Rehearse it with synthetic data.
- server/cli/erase-member.ts and RUNBOOK 'Account deletion requests' steps 5-6 (lines 427-428): keep a private record of erased membership ids and dates for the 7-day restore window; otherwise an erasure made after the restore point can only be recovered from the pre-restore state.
- Owner check (external behaviour, not verified from source): whether a Neon console restore leaves a backup branch of the pre-restore state. If it does, the restore runbook should say to delete it within 7 days, so rows later erased or deleted do not outlive the privacy page's restore-history statement.
- docs/ops/RUNBOOK.md 'Rollback' (line 383): schema compatibility is stated only for the previous app version; say not to roll back further without checking what older code assumes (for example a purge that predates season rows cannot delete a team that has seasons).
- Session renewal may not reach the browser: getCurrentUser (server/auth/index.ts:21-25) calls auth.api.getSession without forwarding response headers and the SPA never calls get-session, so the cookie likely expires 7 days after sign-in even with daily use, contrary to the comment at server/auth/auth.ts:105-106. It fails closed; depends on unverified Better Auth behaviour. Worth a developer test.
- Sessions have sliding 7-day expiry with no absolute lifetime in server/auth/auth.ts:107; a copied token that stays in use is not forced to expire.
- Add an integration case that posts a foreign callbackURL and errorCallbackURL to /api/auth/sign-in/social, so a Better Auth upgrade cannot silently relax the redirect check.
- server/services/access.ts redeemInvite locks invite, team and membership FOR SHARE in one statement while updateMember (and leaveTeam) take the team lock and then update invites: depending on the plan's row-lock order this can deadlock and fail one request with a 500. It fails closed (Postgres aborts one transaction) and was not executed. If it matters, have redeemInvite lock the team row first, with a concurrency test.
- server/api/v1/join.post.ts:24-25: the token-less join redeems whichever invite was last previewed in the browser, while src/pages/JoinPage.vue:51-64 names the team from per-tab sessionStorage. Opening a second valid link in another tab during the OAuth round trip (including one sent by another team's sharer) makes 'Join <first team>' join the second team. It needs the victim to open that link and press Join within 600 s; the welcome then names the team actually joined. Bind the join to the shown invite (send an invite reference with the request, or refuse when it differs).
- server/services/matches.ts createMatch: the deck SELECT joins archetype but locks only deck (FOR SHARE OF deck). If a concurrent patchDeck changes archetype_id while it waits, PostgreSQL's READ COMMITTED row recheck would probably drop the joined row and answer a spurious 404 'deck not found' (source reasoning, not run). Fails closed; robustness only.
- server/services/matches.ts stored idempotency response keeps the reporter's own displayName, and server/cli/erase-member.ts does not delete or rewrite that member's idempotency records; the old name stays until the scheduled purge. No application reader exists after erasure (sessions and user are deleted), so not a finding.
- server/services/members.ts:updateMember: an admin can restore a member who left or was removed (no consent) and remove them again; if that user has no other active membership, this deletes all their sessions. It needs a past membership in that admin's team and only forces a new sign-in, and restore is a documented admin power. Dropping the session deletion would close it, since every request already resolves membership; that changes BACKEND_ARCHITECTURE section 6, so it is an owner decision.
- server/policies/membership.ts:recheckMembership and server/services/access.ts:checkInvite take FOR SHARE on membership rows that updateMember needs FOR NO KEY UPDATE. PostgreSQL lets new share lockers join ahead of a waiting updater, so a member sending continuous overlapping writes might delay their own removal. Not observed; depends on sustained overlap and deploy-level rate limits.
- server/services/access.ts:checkInvite locks team, creator membership and invite in plan-dependent order, while updateMember locks the team then memberships. A concurrent join and removal of the link's creator could deadlock; PostgreSQL would abort one transaction (a retryable 500, nothing partially applied). Locking the team explicitly first in redeemInvite would fix the order.
- No cross-tab sign-out signal (no storage event or BroadcastChannel): another open tab keeps showing already-loaded team data until its next API request answers 401 or it is closed (src/composables/useSession.ts).
- authClient.signOut treats any 2xx as success without reading the body (src/lib/auth.ts); checking Better Auth's success field would make the signed-out page depend on the server's explicit answer.
- Module archetype catalogs are keyed by format only and rely on clearing at team switch (src/composables/useArchetypes.ts); keying by team would remove any ordering dependency between loadCatalog and the switch. No cross-principal path was found.

## 6. Positive source patterns

- Every admin write re-reads the caller's role inside its own transaction, and `updateMember`, `leaveTeam` and erasure serialize on the team row.
- The team comes only from the path and is resolved from the database on each request; a handler refuses to run without it.
- A failed sign-out is now shown as failed, with a retry.
- `?next` and page-retry targets stay on the app's origin.
- No `pull_request` workflow holds a secret.

## 7. Coverage summary

19 covered, 1 candidate (rejected in validation), 1 blocked, 0 deferred. The final critic proposed no missing unit and no reassignment.

**Blocked:** the OAuth redirect and callback unit. Better Auth 1.7.29's source is not available here, so its refusal of a foreign `callbackURL`, its origin check on `/api/auth`, and its state-cookie binding could not be verified. Run 4 closed this unit on the library's documented defaults; this run does not. A local developer test would settle it.

**Rejected:** `agents/qa.md:merge-not-bound-to-tested-head`. The fact is true, but no lower-trust person can use it. It stays as a hardening note.

| Unit | Status | Owner | Prior |
| --- | --- | --- | --- |
| Public-repo PR workflows | covered | hunt-ci | prior_covered_changed_source |
| Privileged database workflows | covered | hunt-ci | prior_covered_changed_source |
| Agent start workflow | covered | hunt-ci | prior_covered_same_source |
| Agent review and intake sessions: QA checkout, install, tests and red-before-green on PR-head c | candidate | hunt-agents | prior_deferred |
| Production database restore and application rollback after erasure, removal, invite revocation, | covered | hunt-restore | prior_deferred |
| Operator and agent shell scripts | covered | hunt-agents | prior_covered_changed_source |
| Sign-in, session and test-mode routes | covered | hunt-auth | prior_covered_changed_source |
| Scheduled purge | covered | hunt-restore | prior_covered_changed_source |
| Public health and sign-in-error routes, member preferences | covered | hunt-pipeline | prior_covered_same_source |
| Invite preview and join | covered | hunt-invites | prior_covered_changed_source |
| Archetype and invite management routes | covered | hunt-invites | prior_covered_changed_source |
| Match, deck and report routes | covered | hunt-matches | prior_covered_same_source |
| Roster management and operator CLIs | covered | hunt-members | prior_needs_validation |
| Season and team timezone routes | covered | hunt-seasons | prior_covered_changed_source |
| Team create, list and leave | covered | hunt-members | prior_covered_changed_source |
| OAuth redirect target and callback flow | blocked | hunt-auth | prior_covered_changed_source |
| Database client TLS and seed guard | covered | hunt-restore | prior_covered_changed_source |
| Feature flags | covered | hunt-pipeline | prior_covered_same_source |
| Team path resolution for every team route | covered | hunt-pipeline | prior_covered_same_source |
| SPA join fragment, navigation, storage and header claims | covered | hunt-client | prior_needs_validation |
| Request pipeline: same-origin, body validation, error handling, logging, schema constraints | covered | hunt-pipeline | prior_covered_changed_source |

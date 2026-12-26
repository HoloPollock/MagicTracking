# Needs validation, run 4 (2026-12-26)

Leads without severity. Do not test them against a deployment.

## A failed sign-out looks successful while the session stays valid

- **Fingerprint:** `client-sign-out-failure-reported-as-signed-out`
- **Claimed root cause:** authClient.signOut does not check res.ok, and useSession's signOut catches every error and unconditionally sets the unauthenticated state, although only a response from the server can end the HttpOnly cookie session.
- **Affected boundary and result:** authClient.signOut() ignores the HTTP status and signOut() swallows a rejected request. The SPA then clears its state and shows a signed-out screen. If the request never reached the server or was refused (offline, a 15 s timeout the server did not act on, a proxy or firewall 429, or possibly a 5xx), nothing ends the database session or expires the HttpOnly cookie. The next person on that browser who opens / or a team page, or goes Back to one, gets the previous user's session, with that user's teams and roles. The session lasts 7 days and renews on use, so continued use can extend it. This needs a shared browser and a failed sign-out. Suggested fix: make authClient.signOut throw when !res.ok, still clear local data, and say that sign-out did not finish, with a retry, instead of showing a plain signed-out page. Regression cases: a rejected fetch and a 429 or 500 answer must not present as signed out.

**Trace**

1. `src/components/AppShell.vue:35` (entrypoint): The user chooses Sign out. The no-team, team-unavailable and join pages call the same signOut.
2. `src/lib/auth.ts:24` (propagation): POST /api/auth/sign-out with a 15 s timeout; the response is discarded, so 429 and 5xx resolve as success.
3. `src/composables/useSession.ts:160` (propagation): A rejected fetch (offline, timeout) is caught and discarded.
4. `src/composables/useSession.ts:161` (sink): Local state is cleared as unauthenticated and the caller shows a signed-out screen, although the server session and cookie may remain.

**Evidence**

- `src/lib/auth.ts:24`: The fetch result is never checked.
- `src/composables/useSession.ts:160`: .catch(() => undefined) before clearing state.
- `src/components/AppShell.vue:36`: Unconditional navigation to the login page.
- `server/auth/auth.ts:106`: Sessions last 7 days and renew on use, at most once a day.
- `src/router/guards.ts:110`: A later visit to / loads the team list with whatever cookie survives.
- `src/router/guards.ts:136`: Opening or going Back to a team page reloads its bootstrap from the server, which would succeed with a surviving cookie.
- `docs/ops/RUNBOOK.md:191`: The documented RL auth rule limits POSTs under /api/auth/ to 20 per 60 s per IP, so sign-out can be answered 429.

**Blocker**

- The surviving session after a failed sign-out has not been observed: local execution of target code is unavailable (node_modules absent, sandbox unproven). Better Auth's source is also unavailable, so it is unknown whether a 5xx from its sign-out handler still expires the cookie.

**Resolution plan**

- local: With a dummy user in a local test-mode app, make POST /api/auth/sign-out answer 429 in a browser test (and separately abort it), press Sign out, then remove the interception and open /. Expected if the claim holds: the sign-in page appears first, then the dummy user's team opens without signing in.
- deployment: Owner check on a preview with a test account: block the sign-out request in browser devtools, press Sign out, unblock, open /, and see whether the session is still there.

## Team admin can sign out a former member again by re-sending the removal

- **Fingerprint:** `server/services/members.ts:updateMember:repeat-removal-deletes-former-member-sessions`
- **Claimed root cause:** The session deletion in updateMember's removal branch is outside the `if (isActive)` guard, so a request that removes nobody still ends the account-wide sessions of a user who is no longer in the admin's team.
- **Affected boundary and result:** PATCH /api/v1/teams/:teamId/members/:id with {status:'removed'} on an already removed membership of the path team, including one whose owner left voluntarily, still deletes every session of that user if they have no active membership in any team. The caller must be an admin of a team the victim once belonged to; any signed-in user can create a team, but the victim must have joined that team at some point. Each request ends the sessions that exist then, so repeating it can sign the victim out before they join or create another team. It is a race against those actions, and it stops working once the victim has an active membership anywhere. No team data is disclosed or changed.

**Trace**

1. `server/api/v1/teams/[teamId]/members/[id].patch.ts:11` (entrypoint): A signed-in admin of the path team submits {status:'removed'} with a former member's membership id; the team middleware checks only the caller's own membership.
2. `server/services/members.ts:108` (propagation): The caller is an active admin and the target row belongs to their team, so the removal branch runs for an already removed target; isActive (line 109) skips only the last-admin check and the status update.
3. `server/services/members.ts:128` (sink): All sessions of target.userId are deleted when that user has no active membership in any team.

**Evidence**

- `server/services/members.ts:122`: The only conditions on session deletion are a non-null target.userId and no other active membership; the target's prior status is not checked.
- `docs/teams/MULTI_TEAM.md:57`: Policy: a user who leaves a team keeps their sessions. This path lets that team's admin delete them afterwards.
- `BACKEND_ARCHITECTURE.md:126`: Policy ties session revocation to a removal. The accepted risk in docs/security/THREAT_MODEL.md covers deletion on removal, not on a repeat request against a former member.
- `tests/integration/services/members.test.ts:236`: The test calls repeat removal a no-op but asserts only removedAt, not sessions.

**Blocker**

- The session deletion on a repeat removal has not been observed: local execution of target code is unavailable (node_modules absent, and the required OS sandbox with read-only target and resource limits is unproven). Source shows no other guard on the path.

**Resolution plan**

- local: With dummy tenants in the integration test database: user S belongs only to team A and leaves (leaveTeam) or is removed by admin A. Insert one new session row for S. Call updateMember(db, adminA, S_membershipId, {status:'removed'}) and count S's sessions. The intended count is 1; current source predicts 0. After a fix that deletes sessions only when isActive is true, expect 1, and the first removal of an active member with no other team must still leave 0.

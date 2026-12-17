# Multiple teams: decision record

Spike [#440](https://github.com/HoloPollock/MagicTracking/issues/440) for the owner-approved scope in [#431](https://github.com/HoloPollock/MagicTracking/issues/431#issuecomment-7723891290): any signed-in user can create a team and become its admin, a person can belong to several teams and switch between them, and each team's data, invites, and admin powers stay inside that team.

## What already holds today

- Every team-owned table carries `team_id`, and the composite foreign keys (`match_deck_fk`, `match_reporter_fk`, `deck_owner_fk`, `deck_archetype_fk`, `invite_creator_fk`, `match_opponent_member_fk`, `archetype_canonical_fk`) make the database itself reject a cross-team reference (SQLSTATE 23503).
- Membership is unique per `(team_id, user_id)` only. Nothing in the schema limits a user to one team.
- Archetypes are per team (`archetype_team_format_name_uq`), and feature flags already have global, team, and membership scopes.
- Every service filters by `viewer.teamId` and validates referenced IDs against it; another team's ID gets the same 404 as a missing one (see the table below).

**The gap:** `resolveMembership` (`server/policies/membership.ts`) picks the user's _oldest_ active membership with `LIMIT 1`. With two memberships, the server silently chooses a team for the caller. `redeemInvite` would also create that second active membership today if a second team existed. It can't in production yet, because `first-admin` refuses once any membership exists.

## Decisions

### 1. Team creation

**Any signed-in user can create a team; each user can create at most 3.** (#431 recommendation, unchanged.)

- `POST /api/v1/teams` with `{ name, displayName }`: team name 1–40 trimmed characters, display name per the existing rule (1–40, #222).
- One transaction: lock the caller's `user` row (`SELECT … FOR UPDATE`), count teams with `created_by_user_id = caller` **in which the caller still has an `active` membership**, refuse with `team_limit_reached` (409) at 3, insert the team, insert the caller's `admin` membership.
- Teams the caller created but has since left (decision 4, "Leaving a team") or been removed from (membership `removed`) don't count, so leaving one frees a slot (owner, #444 12:00Z). It is not a lifetime cap. If an admin later restores the caller's access to such a team, the caller may hold more than 3 created teams; the cap only applies when creating a team.
- Team names are not unique. The switcher shows the team name, and the creator picks it, so two teams called "Testing" only confuse their own members.
- Reason: the cap is the only abuse control needed at this size; an approval queue would need an operator for every friend's team.

### 2. Current team

**The team is in the URL: SPA routes are `/t/:teamId/…` and team-scoped API routes are `/api/v1/teams/:teamId/…`. There is no stored "current team" on the server.**

- Every team-scoped request resolves membership by `(user_id, team_id from the path, status = 'active')`. No code path picks a team implicitly; the `LIMIT 1` lookup is deleted.
- A team ID the caller has no membership in returns `not_found` (404), identical to a team that doesn't exist, so the API is no team-existence oracle. The caller's own removed membership in that team returns `access_removed` (403), as today.
- Reason: a stored selection is shared by every tab and device. A user with two tabs on two teams who switches in one would log the other tab's next match into the wrong team without noticing. A path makes every request explicit, makes deep links and shared links unambiguous, and shows up in logs (`teamId` is an ID, not personal data).
- Team IDs are the existing UUIDs, not slugs, so renaming a team can't break links and no slug uniqueness rule is needed.
- **Landing:** `/` and the old unprefixed SPA paths (`/log`, `/results`, …) redirect to the last team used on this device (`localStorage` `mt:last-team`, cleared with the rest of private state on sign-out) **only if that team is in the `GET /teams` active list**, else the user's oldest active team. A stale value (the user was since removed from that team) is ignored, so it never lands someone on an access-removed page while they still belong to another team. This is only a convenience: the server never reads it. After a create or join, the SPA sets `mt:last-team` to the new team.
- **Team URLs that fail are not dead ends.** Both pages need only `GET /teams`, nothing new on the backend:
  - `/t/<id not mine>/…` (404): one message for "doesn't exist" and "not yours", so the page leaks nothing ("We can't find that team. Check the address, or go to one of your teams."), then a link to each of the caller's active teams.
  - `/t/<removed team>/…` (403): today's access-removed message, plus links to the caller's other active teams when they have any.
- **Zero teams:** a signed-in user with no active membership sees a "no team yet" page with **Create a team** and "Have an invite? Open the link you were sent" instead of today's access-required page. If the user was removed from a team, the page also says so (today's `access_removed` message), without naming other teams' members. Design is #441.

### 3. Invites

- Links stay scoped to one team: the invite row's `team_id` decides the team, never the URL or the caller's other memberships.
- Redeeming a link for a second team is the normal join flow: the preview shows that team's name, the user gives a display name **for that team**, and `POST /join` creates a `member` membership in it. The response adds `teamId` so the SPA navigates to `/t/:teamId/`.
- Already an active member of that team: `already_member` with its `teamId` (no role change, as today). Removed from that team: `access_removed` (as today; an admin restores access).
- Display names stay on the membership, so a person can be "Sam" in one team and "Samuel" in another. `PATCH /teams/:teamId/me/name` renames only that membership.

### 4. Roles

- Member, team sharer, and admin stay per membership, so per team. Being admin of team A grants nothing in team B, because authorization only ever sees the membership resolved from the path.
- The creator is the new team's first admin. The last-active-admin protection stays per team.
- Operators (CLI holders) are not a team role and are unchanged.

**Leaving a team.** No leave action exists today: only an admin can remove a member. The owner's cap rule (#444, 12:00Z) is about teams "you've removed yourself from", so this adds one (owner approved option A, #444 14:45Z):

- `DELETE /api/v1/teams/:teamId/me` sets the caller's own membership to `removed`, the same state as an admin removal: their decks and matches stay, and they show as a former member. It ships behind `multiTeam`.
- The last active admin can't leave while the team has other active members (`last_admin`, as for removal today); they promote someone first. The **sole active member** may leave: the team becomes empty and is cleaned up (decision 5a). The confirmation says so plainly: "You're the last member. {Team} and all its matches and decks will be deleted in 30 days, and nobody can rejoin it."
- No sessions are deleted: the user stays signed in and lands on another team or the no-team page (decision 2).
- Leaving revokes the leaver's own invite links (`revokeInvitesBy`, as removal and `erase-member` do), so a later restore doesn't revive them.
- Coming back works like any removed member: an invite from an active admin returns `access_removed`, and an admin of that team restores access. An emptied team has no way back (decision 5a).
- Reason: without it, a creator who is their team's only admin can never be removed, so that team holds a cap slot forever and the owner's rule can't be met.

### 5. Operator CLIs

- **`first-admin`:** unchanged. It still only bootstraps an empty database (it refuses once any membership exists). Production already has its team; every later team comes from `POST /teams`.
- **`erase-member`:** already handles several memberships: it renames and removes every membership of the user and refuses if they are the last active admin of _any_ of their teams. Changes: the new `team.created_by_user_id` is `ON DELETE SET NULL`, so erasing the user keeps their teams; and because self-created teams often have a single admin, the refusal no longer applies to a team where the user is the **only active member**; that team becomes empty and is cleaned up (decision 5a). A team with other active members still needs the operator to promote one of them first, and the refusal message says so. Tests cover a user in two teams and a sole-member team.
- **`set-flag`:** unchanged; `--team <id>` already exists. The multi-team rollout uses a global flag (see the ticket split), flipped once by Ops.

### 5a. Empty teams

**A team with no active members is marked for cleanup at once and deleted, with everything in it, 30 days later by the existing daily purge.** (Owner, #444 14:45Z: "If a team has no members it should be marked for cleanup and cleaned up somehow.")

- **When a team becomes empty:** only two actions can take the last active member out, because an admin can't remove the last active admin: the sole member leaving (decision 4) and `erase-member` of the sole member (decision 5). Both lock the affected team rows first, in id order (`SELECT … FOR UPDATE`), then the memberships, so the two paths can't deadlock. `erase-member` widens its lock from those teams' active admins to all their active members, so it sees whether the user is the only one. If no `active` membership remains, the same transaction sets `team.emptied_at = now()`.
- **What "marked" means:** `team.emptied_at` is set. Nothing else changes until the purge. No member is active, so the team already shows nowhere: `GET /teams` lists active memberships only, every `/teams/:teamId/…` request is `not_found` or `access_removed`, it doesn't count toward anyone's cap, and its invite links already read as `revoked`, because their creator can no longer invite.
- **No way back in.** Nobody can restore access (no admin is left), and there is no restore tool. A mistaken leave is the reason for the 30-day wait: on request, an operator can clear `emptied_at` and restore one membership by hand during that window. A stale `emptied_at` is harmless anyway: the purge re-checks for active members, and the next emptying resets it. A restore CLI is not planned; it would be its own ticket if that request ever comes.
- **Cleanup:** `purgeExpired` (`GET /api/v1/cron/purge-expired`, already scheduled daily in `vercel.json`) gets one more step, run last: for up to 20 teams per run with `emptied_at` older than 30 days, one transaction per team locks the team row (`FOR UPDATE`), re-checks that no active membership exists (so a restore or join can't race the delete), and deletes, in dependency order, its idempotency records, member preferences, matches (games cascade), decks, archetypes (merged rows, `canonical_id <> id`, first, then the rest), invites, memberships (membership-scoped flag rows cascade), team-scoped flag rows (cascade), and finally the team. A failure in one team is caught and counted, so it never skips the other teams or the earlier purge steps. The counts join the existing log line as `emptiedTeams` and `emptiedTeamFailures`; no team name or row data is logged.
- **What is deleted:** everything that belongs to the team, including its matches and decks. They were only visible to that team's members, and none are left. Nothing outside the team changes: the former members' user rows and their other teams' data are untouched.
- **Cloud and owner:** no new schedule, environment variable, or Neon change, since the existing daily job carries it. Ops only checks the new `emptiedTeams` count in the purge log after the ticket deploys. The deletion is permanent, and the owner asked for it.
- Reason: a marker plus a delayed delete keeps the action that empties a team cheap and reversible for a month, and reuses the purge job, which is already idempotent, tested, and watched by Ops.

### 6. Migration

Today's team, memberships, decks, archetypes, invites, and matches stay exactly as they are; no row is rewritten.

- `team.emptied_at timestamptz NULL` (decision 5a), with a partial index `WHERE emptied_at IS NOT NULL` for the purge.
- `team.created_by_user_id uuid NULL REFERENCES "user"(id) ON DELETE SET NULL`, plus an index on it (it serves the cap count, which joins the caller's membership in each of those teams, and the `SET NULL` scan when a user is erased). NULL for the existing team (it was created by `first-admin`, and the cap doesn't apply to it).
- No new tables. `idempotency_record` is keyed by `actor_membership_id`, which is already per team.
- `member_preference.last_deck_id` becomes a composite foreign key through the membership's team, like the other references. Today it is a plain foreign key that only the service validates; with several teams that is one service bug from a cross-team reference, so it is part of the migration, not optional.

### 7. Cross-team boundaries

Every route below moves under `/api/v1/teams/:teamId` and resolves membership from the path (decision 2). "Path test" is the new route-matrix integration test in the team-context ticket: a member of team A calling the route with team B's ID gets 404, and calling it with their own removed membership gets 403. "ID test" is the existing test that team B's resource IDs are rejected under team A.

| Route (`/api/v1/teams/:teamId` + …)                              | Scoped by                                                               | ID test today                                                                                                                         |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /bootstrap`                                                 | decks, archetypes, flags filtered by path team                          | `services/bootstrap.test.ts` (team B names absent; team B remembered deck → null); add: user in both teams gets only the path team's  |
| `PATCH /me/name`, `PATCH /me/preferences`                        | the path team's membership only                                         | `services/members.test.ts`; preference deck validated against team (add a team B deck case)                                           |
| `GET /decks`, `POST /decks`, `PATCH/DELETE /decks/:id`           | `deck.team_id`; archetype checked against team and format               | `services/decks.test.ts` (team B archetype, team B deck → 404)                                                                        |
| `GET /archetypes`, `POST /archetypes`                            | `archetype.team_id`                                                     | `services/bootstrap.test.ts`                                                                                                          |
| `PATCH /archetypes/:id`, `POST /archetypes/:id/merge`            | id and team                                                             | `services/archetype-admin.test.ts` (team B archetype as source or target → 404)                                                       |
| `GET /matches`, `POST /matches`, `GET/PATCH/DELETE /matches/:id` | `match.team_id`; deck, archetypes, opponent member checked against team | `services/matches.test.ts` (team B deck, archetype, match id, opponent member), `services/match-list.test.ts` (team B match id → 404) |
| `GET /reports/summary`, `/matchups`, `/players`                  | `match.team_id`; filter IDs validated against team                      | `services/reports.test.ts` (never counts team B; team B filter IDs rejected)                                                          |
| `GET /invites`, `POST /invites`, `DELETE /invites/:id`           | `invite.team_id`                                                        | `services/invites.test.ts` (admin of team B revoking a team A invite → 404)                                                           |
| `GET /members`, `PATCH /members/:id`                             | `membership.team_id`                                                    | `services/members.test.ts` (team B membership id → 404; roster has no team B ids)                                                     |

Routes that stay outside a team, and why:

| Route                                               | Scope                                                                                                                                                                                                                                                                                                                                              |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/teams` (new)                           | the caller's own active memberships: team id, team name, own role, own display name, plus the resolved global flags (so a user with no team, and the switcher, can read `multiTeam`), and `removedFrom` (`{ teamName }` of their most recent membership when none is active and it was removed or left, else `null`). Nothing about other members. |
| `POST /api/v1/teams` (new)                          | creates a team (decision 1)                                                                                                                                                                                                                                                                                                                        |
| `POST /api/v1/invites/preview`, `POST /api/v1/join` | the invite's own `team_id` (decision 3)                                                                                                                                                                                                                                                                                                            |
| `GET /api/v1/access`                                | replaced by `GET /teams`; removed (#486)                                                                                                                                                                                                                                                                                                           |
| health, cron, sign-in-error, `/api/auth/**`         | no team data                                                                                                                                                                                                                                                                                                                                       |

Security notes for the build tickets:

- `resolveMembership` takes the path team and is the only way a handler gets a `viewer`. `POST /matches` resolves inside its transaction today; it must take the path team too. A test asserts no unprefixed team-scoped route remains.
- The route-matrix test iterates the route list, so a new route without it fails review (QA gate).
- **Removal and sessions:** removing a member today also deletes all of that user's sessions. With several teams that would sign them out of their other teams. Removal therefore deletes the user's sessions only when no other active membership remains; access to the removed team is cut off immediately anyway, because every request resolves membership from the path.
- **Old routes during the move:** until step 7 removed them (#468), the unprefixed routes refused with `team_required` (409) when the caller had more than one active membership, instead of picking one with `LIMIT 1`. `GET /api/v1/access` went last, once the access-required page read `GET /teams` (#478); it was removed in #486, so no unprefixed team route remains.
- **Abuse ceiling:** the cap counts only the teams the caller still belongs to, so one account can create more than 3 teams over time by leaving one and creating another; the owner accepted this (#444, 12:00Z). The cap is per account, and Google or Discord accounts are free, so it limits casual spam, not a determined abuser with many accounts. Invites, members, and matches per team are not capped today (as for the single team). This is accepted for a small, invite-driven app; per-team caps or a creation allowlist are the next step if Ops sees abuse.

### 8. Frontend

The SPA has no query library; caches are module-level refs and Maps registered with `onClearPrivateState`.

- **Team-scoped state:** the bootstrap, archetype catalogs (`useArchetypes`, keyed by format today), decks, results and filters, match list and match detail, team roster and invites, archetype admin, and the logger draft. All of it belongs to the current team.
- **Before a switch** (any change of `:teamId`: the switcher, back/forward, an edited URL), two guards keep the user's entry (DESIGN_SYSTEM §8, "Failures say what was kept"):
  - **Started match:** if the logger draft has any input, the route guard first asks "Discard this match? You started logging a match for {Team A}." with **Keep logging** / **Discard and switch**. An empty draft switches straight away.
  - **Write in flight:** while any write is pending (a match save, a deck edit), the switcher is disabled and a route change to another team waits for that write to settle, so the user always sees whether it saved. Only reads are ever dropped by the generation bump below.
- **On a switch:** run a team-state clear like `clearPrivateState` but keeping the signed-in session: bump the generation so late **read** responses from the old team are dropped, reset every registered team cache, discard the logger draft (already confirmed above), reset report filters, then load the new team's bootstrap. The remembered deck is already keyed by membership ID, so it needs no change.
- **API client:** builds team-scoped URLs from the route's `:teamId`, never from module state, so a request can't go to a different team than the page it came from.
- **Tests:** a unit test that switching teams clears every registered team cache and drops an in-flight read from the old team; a unit test that a switch with a started draft asks first and one with a pending write waits for it; an e2e that team A data never renders under `/t/<team B>/`.

### 9. Ticket split (build order)

All new behaviour ships dark behind a global feature flag `multiTeam` until the QA regression passes, so `main` stays deployable between tickets.

1. **BE (S): migration** — `team.created_by_user_id` + index; `team.emptied_at` + partial index; composite foreign key for `member_preference.last_deck_id`; schema test; `erase-member` sole-member rule, which sets `emptied_at` (decision 5a), with tests for a user in two teams and a sole-member team being marked.
2. **BE (M): team context** — `/api/v1/teams/:teamId/…` routes for every team-scoped route; membership resolved from the path; route-matrix test (404 other team, 403 removed); removal deletes sessions only when no other active membership remains. The old unprefixed routes stay until the frontend moves (step 7), but refuse with `team_required` when the caller has several active memberships (no `LIMIT 1` pick anywhere).
3. **BE (S): list and create teams** — `GET/POST /api/v1/teams` with the cap of 3 (`POST` behind `multiTeam`; `GET` returns the resolved global flags); contract in `shared/contracts`. Tests: the 4th create is refused, and being removed from a created team frees a slot (leaving is tested in 3a).
   - **3a. BE (S): leave a team** — `DELETE /api/v1/teams/:teamId/me` behind `multiTeam`; tests: a member leaves, the last admin with other members is refused, a sole member leaves and the team gets `emptied_at`, a leave that leaves other active members doesn't mark it, leaving frees a cap slot, the leaver's invite links are revoked, an invite back from an active admin returns `access_removed`. The leave button and its confirmation go in #441.
   - **3b. BE (S): clean up empty teams** — the purge step in decision 5a. Tests: a team emptied 31 days ago is deleted with its matches, games, decks, merged and canonical archetypes, invites, flags, preferences, retry records, and memberships; one emptied 29 days ago stays; a marked team with an active member again stays; another team's rows are untouched; a failing team is counted and the others are still deleted; at most 20 teams per run; running the purge twice is safe; the counts are in the response, and the cron route's doc comment lists emptied teams. Ops checks the log count after deploy. Needs 1 (tests seed `emptied_at` directly).
4. **BE (S): join a second team** — `POST /join` returns `teamId`; a second team can only exist once `POST /teams` is on, so this stays dark with `multiTeam`; tests for joining a second team, already-member, and removed in one team while active in another.
5. **FE (M): team in the URL** — `/t/:teamId/…` routes, landing redirect (checked against `GET /teams`), the two failed-team-URL pages, API client prefix, team-switch guards and clearing with their unit tests. Needs 2 and 3.
6. **Design (#441) → FE (M): create team, switcher, no-team page** — behind `multiTeam`. Needs 3, 4, 5, #441.
7. **BE (S): remove the unprefixed routes and `/access`** — after 5 merges; asserts no unscoped team route remains.
8. **QA (S): two-team regression** — e2e: no data, invite, or admin action crosses teams; switching tabs between teams logs to the right team.
9. **Ops (S): turn on `multiTeam` in production** — after 8 passes.

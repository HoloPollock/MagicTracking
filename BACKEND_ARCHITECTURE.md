# Backend Architecture

Initial proposal — November 15, 2026

Status: TypeScript is the selected backend language. A tooling-only workspace exists; server runtime integration, auth, schema, and API implementations are not yet installed or implemented. The remaining technical details here are proposed; the agreed product scope remains in [PRODUCT_DESIGN.md](./PRODUCT_DESIGN.md). See [FRONTEND_ARCHITECTURE.md](./FRONTEND_ARCHITECTURE.md) for browser behavior and the overall system diagram.

## 1. Recommended stack

Use a **TypeScript Nitro backend**, running on Vercel's **Node.js runtime**, with **Neon Postgres provisioned through the Vercel Marketplace**. Use **Drizzle ORM and versioned SQL migrations**, **Better Auth** for Google/Discord authentication and database-backed sessions, and **Zod** for request/response schemas. Following the frontend simplicity review, propose a Vue/Vite SPA with Nitro API routes instead of requiring Nuxt. Database, permissions, domain rules, and public API contracts remain the same.

Keep domain functions, service operations, database access, and HTTP handlers separate within one application. This provides a clear backend boundary while retaining one deploy, one origin, and one language across the initial app.

**Repository strategy:** one repository contains the Vue frontend, API, backend services, shared contracts/domain functions, SQL migrations, and tests. Use one root package manifest and Bun lockfile, with NVM-managed Node 24 as the runtime target. Bun handles installation and package scripts; this does not change the proposed Vercel server runtime to Bun. No workspace package split or monorepo task runner is needed initially. The frontend document contains the source-layout outline and the P0-to-P1 framework comparison.

Vercel documents server-route deployment through its [Vite + Nitro integration](https://vercel.com/docs/frameworks/full-stack/vite-with-nitro). Verify the exact pinned build and routing before committing to it; Nuxt in SPA mode is the integrated fallback discussed in the frontend document. Vercel's former Postgres product is no longer available for new projects; the current path is an external Postgres integration through its Marketplace. See [Postgres on Vercel](https://vercel.com/docs/postgres). Neon is the proposed provider, not a requirement embedded in the domain model.

No separate object store, Redis service, queue, or analytics database is needed for the agreed P0 data. Notes, decks, games, invites, preferences, and sessions fit in Postgres. Vercel Blob can be added if actual file uploads become a product requirement; it should not hold relational match records. See [Vercel's storage overview](https://vercel.com/docs/storage).

Pin compatible stable library versions when implementation begins. Verify auth-adapter and transaction support together in a small integration check before building the feature set. The initial workspace records one packaging caveat: npm currently resolves the `nitro` package used by the Vite plugin to `3.0.261103-rc`; the stable `nitropack` package is `2.13.6`. Runtime integration is intentionally deferred rather than installing a prerelease implicitly. See the [workspace README](./README.md) for the checkpoint. TypeScript is settled; the exact backend package/build integration is not.

## 2. Selected language and deployment direction

Use TypeScript across the frontend, API contracts, pure result rules, and backend. This keeps one toolchain and allows browser feedback and authoritative server validation to use the same pure functions. Public contracts remain separate from database records and credentials.

Keep the proposed single-origin Vercel deployment and verify its exact build/runtime packaging before application work expands. The application has short transactional requests, OAuth, and SQL reporting; the initial architecture requires no second backend language or independent API service.

## 3. Module boundaries

```text
server/
  api/                   # Nitro routes, served under /api (never a root api/ folder: Vercel builds that separately)
    auth/                # Better Auth handler
    v1/                  # Thin JSON HTTP handlers
  auth/                  # Auth configuration and session-to-viewer lookup
  services/              # Matches, decks, archetypes, membership, invites, reports
  db/
    schema/              # Auth and application schema
    queries/             # Explicit team-scoped persistence/report queries
    client.ts            # Database connection lifecycle
  policies/              # Membership, role, and ownership checks
  utils/                 # Request IDs and error translation
shared/
  contracts/             # Validated API request/response shapes
  domain/                # Pure result validation; no HTTP or DB imports
db/
  migrations/            # Reviewed SQL migrations
```

A request follows: authenticate → resolve current membership → validate input → authorize the requested action → execute a service operation/transaction → return a public response shape.

Service functions own transactions and invariants. A route cannot bypass ownership by passing a client-supplied player or team ID to a generic database update.

## 4. Postgres and connection strategy

Use a single primary Postgres database near the chosen Vercel function region. Keep reporting and writes together for P0; query current records directly rather than maintain counters that can drift after edits, deletions, and archetype merges.

Use Drizzle with `node-postgres` against Neon's pooled connection string. This supports the interactive transactions needed for validation plus dependent writes. Do not choose an HTTP-only query path without checking transaction needs; Drizzle documents its [Neon driver choices](https://orm.drizzle.team/docs/connect-neon).

Use a small connection pool per function instance and an explicit serverless-safe cleanup/lifecycle strategy; do not open a new unrestricted pool per request. Verify the Nitro output's runtime lifecycle when choosing the final pooling helper. Neon documents connection management for Vercel and other elastic platforms in its [serverless pooling guide](https://neon.com/docs/guides/serverless-connection-pooling). Use a separate migration connection as appropriate for the migration tool.

The database region, function region, plan, and pool limit remain deployment choices. Measure cold and warm logger requests; do not assume CDN proximity removes database latency.

## 5. Initial data model

Use stable IDs, server-owned UTC timestamps, foreign keys, and explicit constraints. Include a `team_id` on team-owned records. Multiple teams per deployment are approved and being built behind the `multiTeam` flag ([#431](https://github.com/HoloPollock/MagicTracking/issues/431)); once it ships, each team-scoped request names its team in the path and resolves the caller's membership in that team, never an implicit or stored team ([docs/teams/MULTI_TEAM.md](./docs/teams/MULTI_TEAM.md)).

| Record | Important data and purpose |
| --- | --- |
| Auth user/account/session records | Library-managed OAuth identity and database-backed sessions; unique provider + provider subject. Holds minimal login data only (§6): no password, provider tokens, readable email, provider name, avatar, IP address, or user agent |
| Team | Team identity: name, creating user (nullable, `ON DELETE SET NULL`; at most three per user among teams they still belong to), created-at, emptied-at (set when the last active member leaves; the daily purge deletes the team and all its data 30 days later), timezone (nullable; decides which day a match falls on for seasons) |
| Membership | Team + user, display name, role, active/removed status, removal timestamp; retained for historical attribution |
| Format | Stable keys for Modern, Standard, Pioneer |
| Archetype | Team, format, display name, normalized lookup name, canonical reporting archetype ID |
| Saved deck | Team, owning membership, name, format, current archetype, archive timestamp, edit version |
| Match | Team, reporting membership, deck, recorded format and own archetype, opponent status/archetype, entry mode, outcome, note, optional platform, play context, and game-one play/draw, logged-at/updated-at timestamps, edit version |
| Game | Match, ordinal position, result; unique position within each match |
| Season | Team, format, name, first day, optional last day, edit version; matches never point to one ([docs/seasons/SEASONS.md](./docs/seasons/SEASONS.md)) |
| Invite | Team, creator, token hash, optional expiry, revocation timestamp |
| Member preference | Membership and last selected deck ID |
| Idempotency record | Actor, operation/key, request hash and committed response for retrying creates |

Use app membership as the historical player identity rather than treating OAuth profile details as the match owner. Removing access changes membership status and does not delete the player identity, deck, or match rows.

### Historical deck/archetype information

A match captures its own archetype ID and format at logging time. Reports must not reconstruct those fields from the deck's current archetype. Deck names are intentionally live display names, following the agreed rename behavior.

Keep the original archetype IDs on matches and decks. Each archetype resolves directly to a canonical reporting archetype in the same team and format. On merge, move the source group's canonical mappings to the target in one transaction, retaining original rows and IDs. Keep mappings flat, prevent cycles, and reject cross-format/team merges.

Thus a former deck assignment remains historically identifiable while duplicate names combine in reports. A rename changes the canonical display name without changing results. Catalogs suggest canonical entries and recognize retained aliases so a merged spelling is not immediately recreated as a duplicate.

Use case/whitespace normalization for exact duplicate prevention while retaining the requested display name. Do not use fuzzy matching to merge automatically. A database uniqueness rule handles simultaneous creation of the same normalized name; the API can return the existing archetype.

### Unknown opponents

Represent opponent status explicitly as known or unknown. A known opponent requires an archetype ID; unknown requires that field to be null. A missing selection is invalid. Do not turn an omitted opponent into Unknown during persistence.

### Constraints and indexes

- Unique membership per team/user and provider identity per provider/subject.
- Team/format consistency across deck, match, and archetype references, using composite foreign keys where appropriate.
- Valid role/result/mode values, unique game ordinals, and non-null required fields.
- Restrict deleting referenced decks/archetypes/memberships; archive or change status instead. Owner deletion of a match removes its game rows transactionally.
- Index recent matches by team + logged-at + ID and player + logged-at + ID.
- Index deck, recorded own archetype, opponent archetype, and format filters as query plans justify.
- Use a record version for match/deck/season edits to detect stale updates.

Cross-row rules such as game ordering and the two-win stop belong in the transactional service layer, with database constraints as additional protection where practical.

## 6. Authentication, membership, and invites

Use Better Auth's [Nitro integration](https://better-auth.com/docs/integrations/nitro) and [Drizzle adapter](https://better-auth.com/docs/adapters/drizzle). Configure only the agreed [Google](https://better-auth.com/docs/authentication/google) and [Discord](https://better-auth.com/docs/authentication/discord) providers. Keep database-backed sessions in secure, HTTP-only cookies; provider credentials and database URLs stay server-only. Validate handler compatibility across the pinned Nitro/auth releases instead of copying a framework-specific example without checking its request/response APIs.

Disable account linking explicitly: Better Auth enables linking by default, so relying on the absence of a linking UI is insufficient. See [users and accounts](https://better-auth.com/docs/concepts/users-accounts). Enforce one provider account per application user. A same-email collision from another provider returns a clear use-your-original-provider error instead of linking silently; the comparison uses the keyed email hash below, not a stored address.

Treat the provider's subject ID, not its email, as the identity key. Discord can return no email for phone-only accounts; validate the documented provider mapping against the pinned auth release so those users are not accidentally excluded.

Sign-in is OAuth only, and the auth records hold as little personal data as possible (owner decision, #79). The library's columns stay, kept empty or neutral, with database `CHECK` constraints where a column must stay empty:

- **Email:** never stored readable. When the provider marks the email verified (Google `email_verified`, Discord `verified`), store `<HMAC-SHA256(AUTH_EMAIL_HMAC_KEY, trimmed lowercase email)>@hash.invalid` as the auth email, so the library's same-email check still detects a different-provider sign-in. Otherwise, and when there is no email, store `<provider>-<subject>@users.invalid`; an unverified email must not block someone else's sign-up. `AUTH_EMAIL_HMAC_KEY` is a random server-only secret, separate from the auth library's own secret. The address is unusable for email sign-in and is never logged or returned.
- **Passwords:** email/password sign-in stays disabled, including for test-mode sign-in; the password column must be `NULL`.
- **Provider tokens:** access, refresh, and ID tokens and scope are discarded (`NULL`); the app never calls provider APIs after sign-in.
- **Profile:** the auth user's name is a neutral placeholder and its image is `NULL`. The player's name lives only on the membership display name.
- **Sessions:** IP address and user agent are not recorded (`NULL`).

Authentication establishes identity; active membership grants team access. Every protected request resolves current membership from the database, so a role change or removal is not delayed by a long-lived role claim inside a cookie. Revoke the user's sessions on removal when they have no other active membership; with other teams left, removal cuts access to that team only, because every request resolves membership for the team it names. A successful OAuth callback alone cannot create active team membership: membership comes only from an invite, from creating a new team (as its admin), or from the operator bootstrap.

On-request erasure (#232 2A) is the operator CLI `server/cli/erase-member.ts`: one transaction deletes the auth user (accounts, sessions, and hashed email cascade), sets `membership.user_id` to null (`ON DELETE SET NULL`), and renames every membership of that user to a removed "Former member"; matches and decks stay, and it refuses to remove a team's last active admin.

### Initial admin

Bootstrap the first admin through an operator-controlled setup tied to an expected provider identity, with a transaction preventing repeated initialization. Do not make the first public visitor an admin. Protect the last active admin from removal/demotion to avoid an inaccessible team.

### Invite redemption

1. An admin or team sharer creates a cryptographically random invite token. Store its hash, creator, and expiration/revocation state; return the raw link to the creator once.
2. The invitee opens the link. Exchange the token for short-lived server-managed join state before OAuth redirects, keeping it out of callback URLs and logs.
3. After authentication, revalidate the pending invite, its expiry/revocation, and the inviter's current authority. Create member access transactionally.
4. Existing active members do not receive a role change from redeeming a link. New members always start as members.
5. The invitee gives their own display name (1–40 characters, trimmed) when joining; it names only a new membership, never an existing one. Each member can change their own name later with `PATCH /me/name`; admins cannot rename others ([#222](https://github.com/HoloPollock/MagicTracking/issues/222)).

Links are reusable, expire after seven days by default, and may be non-expiring. Admins revoke any link; team sharers revoke their own. Invalidate an inviter's links when they lose invitation authority. Proposed removal behavior: removed memberships are not reactivated by ordinary invite redemption; an admin explicitly restores access. This avoids a retained reusable link immediately undoing access removal and is a technical policy to confirm during review.

Use the auth library's OAuth state and provider-supported PKCE handling. Validate return destinations against local allowed routes. Apply trusted-origin/CSRF checks to cookie-authenticated mutations; never implement a destructive GET endpoint. Render notes as plain text.

## 7. Match write contract and validation

A create request contains a deck ID, an explicit opponent selection, entry mode, optional note, and either an ordered game sequence with any required draw confirmation or an explicit match-only outcome. It has an idempotency key. Player, team, format, and logged-at time are server-derived.

For ordered games:

- Require at least one completed game and allow only W/L/D values.
- Scan the entire sequence. Reject entries after the first point either side reaches two wins; a third game after W–W is invalid even if its result is a draw.
- Draws do not count toward either side's two wins and can extend the sequence beyond three games.
- Derive a match win/loss from the greater number of game wins, including completed 1–0 scores.
- Equal game wins derive a draw only with explicit draw confirmation.

For match-only entry, require an explicit W/L/D outcome and no game rows. Selecting match Draw is the explicit draw choice; it does not need a fabricated tied sequence. An entry with zero games is never implicitly converted to this mode.

Inside one transaction, check active membership and deck ownership/state, resolve the deck's current format/archetype, validate opponent format/team, insert the match and games, and persist the idempotent result. Coordinate with concurrent deck edits/archiving so the snapshot matches the validated deck. Use database time for the original logged-at timestamp; preserve it on later edits.

An identical retry returns the original response. Reusing a key with a different request returns a conflict. The idempotency record must commit with the match, not in instance memory or after returning success. This only prevents retries of the same report; it does not reconcile different teammates' entries. Idempotency records are kept 24 hours and then purged on a schedule; a retry after that is treated as a new request.

Match edits revalidate the complete replacement state and update the game rows atomically. The optional match details (platform, play context, and game-one play/draw) are the exception: an omitted detail keeps its stored value, and `null` clears it. Version checks prevent silent overwrites from stale tabs. Owners may edit/delete; admin status does not grant write access to another player's match.

## 8. Proposed JSON API

This is a resource outline, not a frozen endpoint specification. Keep authentication under the library's `/api/auth/**` and application endpoints under `/api/v1`.

| Endpoint/group | Responsibility |
| --- | --- |
| `GET /bootstrap` | Viewer/capabilities, owned active decks, remembered deck, formats, selected-format catalog |
| `PATCH /me/preferences` | Update the owned last-selected deck |
| `PATCH /me/name` | Rename the caller's own membership (1–40 trimmed characters, #222) |
| `GET/POST /decks`, `PATCH/DELETE /decks/:id` | Team reads, owner create/edit/archive, unused-deck deletion |
| `GET/POST /archetypes` | Format-specific catalog and inline creation |
| `PATCH /archetypes/:id`, `POST /archetypes/:id/merge` | Admin rename/merge |
| `GET/POST /matches`, `GET/PATCH/DELETE /matches/:id` | Filtered recent list and owner-managed match records |
| `GET /reports/summary` | Personal/team W–L–D, sample sizes, win percentage and Wilson interval |
| `GET /reports/matchups`, `GET /reports/players` | Deck/archetype/opponent groupings and player comparison rows |
| `GET/POST /seasons`, `PATCH/DELETE /seasons/:id` | Team reads, admin create/edit/delete |
| `PUT /time-zone` | Admin sets the team's timezone for seasons |
| `GET/POST /invites`, `DELETE /invites/:id` | Authorized link creation/listing/revocation |
| `POST /join` | Server-validated invite redemption after authentication, with the new member's name |
| `GET /members`, `PATCH /members/:id` | Roster; admin role/status management |

Each listed path is relative to `/api/v1`. Once multi-team ships, team-scoped paths are under `/api/v1/teams/:teamId`, and `GET/POST /teams` lists the caller's teams and creates one ([docs/teams/MULTI_TEAM.md](./docs/teams/MULTI_TEAM.md) §7). All reads and filters are scoped to the path's team, and referenced IDs are validated within it. An invite list returns metadata, not stored raw tokens. Use cursor pagination for match lists and allowlisted sort/grouping options for reports.

Return stable error codes, field errors where relevant, and a request ID. Distinguish unauthenticated, access removed, forbidden ownership, invalid result, stale edit, and idempotency conflict without exposing database messages or other teams' records.

## 9. Reporting and confidence intervals

Build a common filtered-match query, resolving recorded archetype IDs through canonical mappings. Use it for counts, matchup groups, player rows, and recent-match views. A deck filter uses the saved deck ID; an own-archetype filter uses the match's historical archetype resolved to its canonical reporting group. A season filter uses the season's format and the logged-at date in the team's timezone ([docs/seasons/SEASONS.md](./docs/seasons/SEASONS.md)); no season is stored on a match.

Count each stored report once, joining aggregated game data only when needed to avoid multiplying match counts by game count. Include former members and archived decks in historical results. Include Unknown opponents as their own reporting bucket.

Calculate W, L, D, total = W + L + D, decisive N = W + L, and win rate p = W/N. Draws never enter the rate or confidence-interval denominator. With N = 0, return null for the rate and both interval bounds.

Compute the two-sided 95% Wilson interval in a pure backend statistics function with z = 1.959963984540054:

```text
denominator = 1 + z²/N
center = (p + z²/(2N)) / denominator
halfWidth = z * sqrt(p*(1-p)/N + z²/(4N²)) / denominator
lower = center - halfWidth
upper = center + halfWidth
```

Return rates/bounds as numbers between zero and one and round only for display. Apply the interval to player/team summaries and player comparison summary rows, not every matchup cell. The agreed method and its [NIST reference](https://www.itl.nist.gov/div898/handbook/prc/section2/prc241.htm) are recorded in the product design.

Team reports remain player-reported totals. Do not deduplicate internal teammate matches or claim the Wilson calculation adjusts for their dependence. Include the agreed concise reporting explanation. No materialized aggregates, charting service, or background recomputation is initially necessary; revisit this only after measuring real query cost.

## 10. Deployment, environments, and operation

- **One production Vercel project** for the proposed Vue/Vite assets and Nitro API functions, with a stable custom domain for OAuth callbacks. Route APIs/auth before the SPA fallback; a missing API route must not return `index.html`.
- **Neon through Vercel Marketplace**, with the production database isolated from development/staging. Vercel injects integration credentials; verify their environment scopes before deploying.
- **Local development:** Vite with its Nitro integration plus local Postgres or an isolated Neon development branch, with test identities and no production credentials.
- **Preview deployments:** isolated databases/branches seeded with synthetic data. If enabling automatic Neon previews, verify which parent data they inherit before sharing them; isolation is not the same as anonymization. See [Neon's Vercel-managed integration](https://neon.com/docs/guides/vercel-managed-integration).
- **OAuth testing:** a stable staging domain with separate provider credentials/callbacks. Arbitrary preview hostnames should not be assumed to work with production OAuth callbacks. Test the full auth flow on staging; use controlled test sessions only in isolated test environments.
- **Migrations:** generate reviewed SQL, test it on an isolated database, then apply it through a single serialized release step. Do not run migrations in request handlers or let parallel production builds race them. Use compatible schema changes so an application rollback remains possible.
- **Recovery:** select a database plan with an appropriate backup/restore window and rehearse a restore before depending on it. Application deployment rollback does not restore deleted database data. Confirm current plans and costs during provisioning rather than assume a free tier supplies the needed recovery features.
- **Observability:** structured request IDs, route timings, database errors, and save/report failure rates through Vercel logs/observability. Never log session cookies, raw invite/OAuth tokens, email addresses or OAuth profiles, or match notes.
- **Abuse controls:** bounded payloads and pagination, plus deploy-level rate limits for authentication/invite and write paths. Use durable limits rather than per-instance counters; add a separate rate-limit store only if the selected deployment controls need it.

Provisioning services, creating provider credentials, and deploying are later implementation steps. This proposal does not create resources or incur hosting charges.

## 11. Future features without premature infrastructure

- **Seasons:** a team/format date-range table and one timezone per team, applied to the existing logged-at timestamp ([docs/seasons/SEASONS.md](./docs/seasons/SEASONS.md)), behind the `seasons` flag. Match and deck records hold no `season_id`.
- **Revisions:** add revision records and an optional historical match reference later. Legacy matches remain revision-unspecified; never assign the current list retrospectively.
- **Platform/context/play-draw:** add nullable fields later, preserving unspecified legacy values.
- **Multi-team:** approved and planned in [docs/teams/MULTI_TEAM.md](./docs/teams/MULTI_TEAM.md): team in the path, per-team roles, creation capped at three per user, shipped behind a feature flag.
- **Reconciliation:** add explicit links between reports later. Idempotency keys and coincident timestamps must not be used to infer duplicate teammate reports.

**Feature flags** are the only way to ship a feature dark (spike #260). Each flag is declared once in `shared/flags.ts`; values live in the `feature_flag` table as global, team, or membership rows, and the most specific row wins. A flag with no row is off. The server is authoritative: `/bootstrap` returns every flag resolved for the viewer so the SPA can hide UI, while a flagged route calls `requireFlag` and answers the same 404 as an unknown API route when the flag is off. Operators flip flags with `server/cli/set-flag.run.ts`, which takes effect on the next `/bootstrap`; `--prune` deletes rows for flags that are no longer declared.

## 12. Verification and implementation sequence

Before full implementation, verify stable backend packaging, the Vite/API deployment, SPA deep links, API/fallback precedence, auth adapter, and transactional Postgres connection together. If the integration requires excessive manual assembly, compare Nuxt SPA mode against that concrete work.

Then build a thin end-to-end slice: sign-in and membership → one saved deck and archetype → idempotent match save → personal summary. Expand to team reports, admin maintenance, invitation lifecycle, and polished editing afterward.

Meaningful implementation checks include:

- Result sequences with draws, early completed scores, tied confirmation, and entries after two wins.
- Wilson intervals at zero decisive matches, one match, all wins, all losses, and known reference values.
- Permission boundaries, including cross-owner IDs, removed memberships, and admin read-only access to others' matches.
- Concurrent duplicate submits/archetype creates, stale edits, and transactional rollback.
- Historical archetype preservation, canonical merge grouping, archived decks, and removed-member totals.
- OAuth/provider-linking behavior (including the hashed-email different-provider refusal and the empty auth-data columns), invite expiry/revocation, and private cache isolation.
- Production-shaped query plans and logger timing on mobile connections.

TypeScript is settled. The next implementation checkpoint verifies runtime/build integration, database/auth choices, and the proposed removed-member restoration policy. The workspace currently provides tooling and directory boundaries; product features remain for subsequent work.

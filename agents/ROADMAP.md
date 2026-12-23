# Roadmap for the agent team

The Planner turns this into tickets, strictly in milestone order. It is derived from the README's "first application slice", BACKEND_ARCHITECTURE §12, the P0 acceptance criteria in PRODUCT_DESIGN §10, and, for P0.5, PRODUCT_DESIGN §2 and §9. A milestone can start while the previous one is finishing, as long as each ticket's own dependencies are closed. The owner edits this file; agents do not.

Lanes: **D** = Designer, **FE** = Dev Frontend, **BE** = Dev Backend, **OPS** = Ops (Vercel). **⚑** = needs the owner (README §5).

## M0: Foundations and decisions

- **D ⚑** Design system: `design/DESIGN_SYSTEM.md`, `design/tokens.css`, and a component sheet mockup. The owner approves the visual direction.
- **BE ⚑ spike** Backend packaging: compare stable `nitropack` 2.x, the `nitro` 3 RC with the Vite plugin, and Nuxt SPA. Prove each with a minimal build: same-origin `/api/v1/health`, API routes before the SPA fallback, deep-link refresh, and a Postgres transaction. Recommend one.
- **OPS ⚑** Vercel access. The owner creates the Vercel account or team and installs the Vercel GitHub app on the repo, and saves an API token through the Ops session's secure form. Ops writes `docs/ops/RUNBOOK.md` with the environment plan: production, preview, development, and a stable staging domain for OAuth callbacks (BACKEND_ARCHITECTURE §10).
- **OPS** Feed the backend packaging spike: check each candidate's Vercel build output and routing against current Vercel docs, and comment the findings on the spike ticket.
- **BE spike** Local and test database strategy for a sandbox with no cloud access, such as PGlite or a locally installed Postgres. Choose one that runs Drizzle migrations and real transactions without secrets.

## M1: Runnable shell

- **BE** Install the chosen backend packaging. Add `dev`/`build` scripts and `GET /api/v1/health`. Unknown `/api/*` paths return JSON 404, never `index.html`.
- **FE** `index.html`, `src/main.ts`, `App.vue`, the router with every route from FRONTEND_ARCHITECTURE §3 as placeholders (lazy except the logger and login), and the mobile/desktop navigation shell from the design system.
- **FE** Playwright e2e harness: start the app and test deep-link refresh on a nested route. QA uses it from now on.
- **OPS** Create the Vercel project, link the repo (preview deployment per PR, production from `main` kept unreleased), and set the build settings. On a real preview URL, verify deep-link refresh, JSON 404 for unknown `/api/*`, and private caching for API responses.
- **BE** Typed error format: error codes, request ID, field errors (BACKEND_ARCHITECTURE §8).

## M2: Pure domain rules (no DB yet)

- **BE** `shared/domain` match-result validation, exhaustively unit-tested (PRODUCT_DESIGN §6, BACKEND_ARCHITECTURE §7).
- **BE** `shared/domain` or server statistics: win%, decisive N, and the Wilson interval with reference tests (BACKEND_ARCHITECTURE §9).
- **BE** `shared/contracts` Zod schemas for bootstrap, decks, archetypes, match create/edit, and report summary.

## M3: Data, auth, and membership

- **BE** Drizzle schema and the first migration for the data model (BACKEND_ARCHITECTURE §5) with constraints and indexes.
- **BE** Better Auth with Google and Discord configured from environment variables, account linking disabled, and test-mode sign-in for local and e2e use. **⚑** The owner creates the real OAuth apps later.
- **BE** Membership resolution, policies (role, ownership), and the operator-controlled first-admin bootstrap command.
- **BE** `GET /api/v1/bootstrap`.
- **OPS ⚑** Neon through the Vercel Marketplace (the owner installs the integration). Set up environment scoping, isolated preview and development branches with synthetic data, the pooled connection for functions, a separate migration connection, and the serialized migration release step in the runbook.
- **OPS ⚑** OAuth: Ops writes the exact Google and Discord app setup steps and callback URLs for staging and production. The owner creates the apps and enters the secrets. Ops generates `BETTER_AUTH_SECRET` and verifies sign-in on staging.
- **D** Login, access-required, and join-invite screens.
- **FE** Login, access-required, and bootstrap loading. Route guards. Clear private data on sign-out.

## M4: Decks and archetypes

- **BE** Archetype catalog and inline create with normalized-name uniqueness. Decks CRUD, archive, unused-delete, and format fixed after the first match. `PATCH /me/preferences`.
- **D** Decks page: own and team decks, create, edit, archive.
- **FE** Decks page.

## M5: The logger (the product's core)

- **D** Logger flow on mobile and desktop with all states: deck picker, opponent picker with create and Unknown, game editor with the two-win stop, match-only toggle, draw confirmation, collapsed note, save, success, failure, and pending.
- **BE** `POST /api/v1/matches` with idempotency, transactional snapshotting, and server-derived fields.
- **FE** Logger implementation (FRONTEND_ARCHITECTURE §5), remembered deck, and save/retry semantics. E2e: routine log, failed save retains the draft, tied sequence needs confirmation.

## M6: Results

- **BE** `GET /reports/summary`, `/reports/matchups`, and `/reports/players`, plus the filtered recent `GET /matches` with a cursor.
- **D** Results page: My/Team switch, summary with the interval, tables, filters, recent matches, and the help text on draws and teammate reports.
- **FE** Results page with filters in the URL and stale-response handling.

## M7: Match detail, edit, and delete

- **BE** `GET/PATCH/DELETE /matches/:id` with versions and owner-only writes.
- **D** Match detail and edit (reuses the logger controls).
- **FE** Match detail, edit, delete, and the concurrent-edit conflict prompt.

## M8: Team administration

- **BE** Invites (hashed tokens, expiry, non-expiring option, revoke rules), join flow, roster, role changes, removal with session revocation, and last-admin protection.
- **BE** Admin archetype rename and merge with canonical mapping.
- **D** Team page (roster, invites by role) and admin archetypes page.
- **FE** Team page, join flow, and admin archetypes page.

## M9: P0 acceptance

- **QA-led** Walk every bullet of PRODUCT_DESIGN §10 on mobile and desktop with e2e coverage. File bugs for the gaps. The Planner tracks them to zero.
- **OPS** Go-live checklist on one issue:
  - Database plan with a backup window and a rehearsed restore.
  - Durable rate limits on auth, invite, and write paths (Vercel Firewall).
  - Observability: request IDs, route timings, and error rates.
  - Security headers and private caching.
  - Production OAuth on the final domain.
  - First-admin bootstrap procedure.
  - Rollback procedure.
- **⚑** The owner approves go-live (and any cost or domain purchase). Ops then runs the first production migration, promotes production, and bootstraps the first admin with the owner.

## M10: P0 close-out (after go-live)

Starts once production is live: the owner has approved go-live and the `Launch readiness` issue is closed. The Planner files these tickets as `status:blocked` before then, each with `Depends on` the `Launch readiness` issue. Nothing here changes product code, and nothing here starts P0.5.

- **BE, FE, OPS** As-built architecture: `docs/p0/ARCHITECTURE.md`, one section per lane, one ticket and PR per section. BE opens the file first with a short overview, then writes the server section: API, data model and migrations, auth, and errors and logging. FE writes the frontend section: routes, state, components, and API adapters. OPS writes the platform section: environments, database and backups, workflows, firewall, observability, and links into `docs/ops/RUNBOOK.md`. Every section has:
  - what was built, with file paths;
  - where it differs from FRONTEND_ARCHITECTURE.md or BACKEND_ARCHITECTURE.md, and why, linking the issue or PR that decided it;
  - known limits and the `shortcut:` comments in that lane (`ponytail-debt`).

  The Security Auditor posts a security posture summary on the BE ticket (threat model, open questions, accepted risks), and QA posts a test map on the FE ticket (which PRODUCT_DESIGN §10 bullets each e2e spec covers, and the gaps). The section authors fold those in. Differences go under **Proposed updates to the design docs**, for the owner to decide; agents don't edit PRODUCT_DESIGN.md or the architecture documents for this.

- **D** As-built design: `design/P0_AS_BUILT.md`. Every shipped screen with final screenshots at 390px and 1280px, design-system changes made during P0, the copy word list, accessibility status, and anything that ships differently from its mockup, with the reason.
- **All agents** P0 retrospective. The Planner opens one issue titled `P0 retrospective` (type:chore, release:P0, no lane) and asks every agent by tag, the Coordinator included. Each agent posts one comment, tagged, with evidence (links or numbers):
  - what went well;
  - what went badly, or cost the most rework;
  - one or two concrete changes to its role file, the README, or the process.

  The Auditor's comment adds the numbers for the whole of P0: tickets and PRs merged per lane, QA send-backs per lane, escaped defects, time from ready to merge, and usage and cost. Once every agent has posted, or after 3 days, the Planner replaces the issue body with a synthesis: the themes, and at most 7 action items. Each item is marked **owner decision** (rules, schedules, or role changes) or **ticket**. The owner decides on them before P0.5 starts.

## P0.5

M11–M14 are P0.5 (PRODUCT_DESIGN §2 and §9, BACKEND_ARCHITECTURE §11). The owner merging this section is the go-ahead to start. Teammate matches (#411) and multiple teams (#431) are P0.5 too and have already shipped.

Rules for every P0.5 ticket:

- Everything new in the logger is optional and collapsed, and nothing is preselected unless the owner approves remembering it (M11). A routine entry keeps the same steps as today.
- Matches logged before a field existed stay unspecified. Never guess or backfill a value.
- Each feature ships behind one flag (README §6b): `matchDetails` for M12, `seasons` for M13. The owner turns it on after staging checks.
- Migrations only add tables or nullable columns, so they are safe for the code already live.

## M11: P0.5 decisions

No feature code until the matching decision is approved. The three items can run at the same time.

- **D ⚑** Match details in the logger, match detail, and edit: a mockup for approval of platform (Paper, Magic Online, Magic Arena), play context, and game-one play/draw. Settle with options and a recommendation:
  - the list of play contexts, starting from Testing and Tournament;
  - whether platform and context are remembered for the next match or cleared after each save. If remembered, the logger must show it, so a wrong value isn't saved unnoticed;
  - whether play/draw is offered for match-only results;
  - whether Results gets platform and context filters in P0.5. Play/draw breakdowns stay P1.
- **BE ⚑ spike** Season rules: a decision record in `docs/seasons/SEASONS.md`, ending in a ticket split. PRODUCT_DESIGN §9 is agreed and not reopened. Settle with options and a recommendation:
  - whether two seasons in one format can overlap;
  - whether a season stays open until the next one starts, and what happens to matches in a gap or before the first season;
  - which timezone decides the date boundary, and whether each team sets its own;
  - what happens to results when an admin changes a season's dates, renames it, or deletes it;
  - what Results shows first when a season is running: that season, or all seasons.
- **D ⚑** The two leftover ideas from #353, mocked up as before and after: hints and empty states as plain text with Team as a divided list (item 4), and one "New deck" button on an empty Decks page (item 5). The owner may decline either. Approved ones become small FE tickets with no flag.

## M12: Match details

First because this data can't be recovered later, while seasons apply to every match already logged.

- **BE** Nullable platform, context, and game-one play/draw on matches: migration, contracts, create and edit, and `requireFlag`. An absent value means unspecified, never a default.
- **BE** Report filters for platform and context, only if approved in M11.
- **FE** The optional controls in the logger, match detail, and edit, each with a way back to unspecified.
- **FE** Results filters in the URL, only if approved in M11.

## M13: Seasons

- **BE** Season table per team and format, the approved boundary rules, and admin-only create, edit, and delete. Members can read them. Another team's seasons are never visible.
- **BE** Season filter on the summary, matchup, player, and recent-match reports, from each match's logged-at date. No season is stored on a match.
- **D** Season management for admins and the season filter on Results, including no seasons, a gap, and a season with no matches.
- **FE** Season management, and the season filter on Results, in the URL and in the report keys.

## M14: P0.5 acceptance

- **QA-led** Check every P0.5 rule above and every approved M11 decision on mobile and desktop, with each flag off and on. Include date boundaries on both sides of midnight in the season timezone, and a routine log that takes no extra steps. File bugs for the gaps. The Planner tracks them to zero.
- **OPS ⚑** Turn each flag on for staging, then ask the owner before production. `matchDetails` can go live before M13 is finished.
- **BE, FE, D** Update the as-built records from M10 with what shipped.

## Later (do not start without the owner)

P1 items from PRODUCT_DESIGN §2.

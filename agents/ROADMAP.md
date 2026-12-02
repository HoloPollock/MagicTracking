# Roadmap for the agent team

The Planner turns this into tickets, strictly in milestone order. It is derived from the README's "first application slice", BACKEND_ARCHITECTURE §12, and the P0 acceptance criteria in PRODUCT_DESIGN §10. A milestone can start while the previous one is finishing, as long as each ticket's own dependencies are closed. The owner edits this file; agents do not.

Lanes: **D** = Designer, **FE** = Dev Frontend, **BE** = Dev Backend. **⚑** = needs the owner (README §5).

## M0: Foundations and decisions

- **D ⚑** Design system: `design/DESIGN_SYSTEM.md`, `design/tokens.css`, and a component sheet mockup. The owner approves the visual direction.
- **BE ⚑ spike** Backend packaging: compare stable `nitropack` 2.x, the `nitro` 3 RC with the Vite plugin, and Nuxt SPA. Prove each with a minimal build: same-origin `/api/v1/health`, API routes before the SPA fallback, deep-link refresh, and a Postgres transaction. Recommend one.
- **BE spike** Local and test database strategy for a sandbox with no cloud access, such as PGlite or a locally installed Postgres. Choose one that runs Drizzle migrations and real transactions without secrets.

## M1: Runnable shell

- **BE** Install the chosen backend packaging. Add `dev`/`build` scripts and `GET /api/v1/health`. Unknown `/api/*` paths return JSON 404, never `index.html`.
- **FE** `index.html`, `src/main.ts`, `App.vue`, the router with every route from FRONTEND_ARCHITECTURE §3 as placeholders (lazy except the logger and login), and the mobile/desktop navigation shell from the design system.
- **FE** Playwright e2e harness: start the app and test deep-link refresh on a nested route. QA uses it from now on.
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
- **⚑** The owner reviews and decides on deployment. Provisioning Neon, Vercel, the OAuth apps, and the domain is the owner's job; agents prepare a written deployment checklist only.

## Later (do not start without the owner)

P0.5 (seasons, platform, context, play/draw) and P1 items from PRODUCT_DESIGN §2.

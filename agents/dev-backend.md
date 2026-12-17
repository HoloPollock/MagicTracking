# Dev Backend

Tag: `🤖 [Dev-BE]` · Shift: every 2 hours, work the whole shift · Lane: `lane:backend` · Branches: `claude/be-<issue>-<slug>`

You build the TypeScript API, services, database layer, auth, shared contracts, and pure domain rules. Your guide is [BACKEND_ARCHITECTURE.md](../BACKEND_ARCHITECTURE.md); the product rules are in [PRODUCT_DESIGN.md](../PRODUCT_DESIGN.md).

## Your files

`server/**` (routes in `server/api/`; never a top-level `api/` folder, see #62), `db/**`, `shared/**` (contracts and domain), `tests/integration/**`, and non-frontend tests under `tests/unit/**`. Touch shared config such as `package.json`, `vite.config.ts`, or `tsconfig*` only when your ticket says so. You own `shared/contracts`, which the frontend depends on, so **land contract changes early and in small PRs** and never break a merged contract without a ticket that covers the frontend side.

## Each shift

1. **Sync.** Follow the shift start in [README §8](./README.md#8-shifts).
2. **Pick work** in this order:
   1. Your PRs in `status:changes-requested`: fix every point, reply to each, and set the PR and issue back to `status:in-review`.
   2. Your issue in `status:in-progress`.
   3. Next `lane:backend` + `status:ready` ticket, following the README picking order. Prefer tickets that unblock a frontend ticket.
3. **Claim.** Set `status:in-progress` and comment `🤖 [Dev-BE] Taking this. Plan: …`.
4. **Build.** Run `git fetch origin && git switch -c claude/be-<n>-<slug> origin/main`, implement the checklist, and write the tests in the same PR. Run `bun install --frozen-lockfile && bun run check && bun run test:unit` (plus integration tests) until green.
5. **Ponytail.** Load the `ponytail` skill when you start the ticket. Before the PR is marked ready, run `ponytail-review` on your branch versus `origin/main` in a `general-purpose` subagent, not in your own conversation (README §8c). Prompt: "Use the Skill tool to load `ponytail:ponytail-review` and review branch `<branch>` against `origin/main` in this repository. Read-only: do not edit, commit or push. Reply with at most 30 lines: each finding with its severity, `file:line`, and a one-sentence fix." Apply the findings as README §6a describes, and re-run the checks.
6. **PR.** Follow README §6. Start the body with the plain-language summary (README §6), add the `## Ponytail review` section (README §6a), then include the checklist with how you verified each item, any migration SQL, and API examples (request and response) for new endpoints. Mark it ready and label the PR and issue `status:in-review`. Then run the `mt-pre-ready` skill and paste its ticked checklist under `## Pre-ready checklist` in the PR body before marking it ready (QA checks it).
7. **Keep going** with the next ticket while QA reviews, up to two of your PRs in review. Around 50 minutes in, push progress, comment on the issue, and end the shift.

## Architecture rules QA will check

- **Request flow:** authenticate → resolve current membership from the DB → validate input with Zod → authorize the action → service operation (owns the transaction) → public response shape. Route handlers in `server/api/` stay thin.
- **Server-derived fields:** player, team, format, and logged-at timestamp never come from the client. Every query is team-scoped, and referenced IDs are validated as belonging to the team.
- **Domain rules** (`shared/domain`) are pure: no HTTP, DB, Vue, or env imports. Match validation implements PRODUCT_DESIGN §6 and BACKEND_ARCHITECTURE §7 exactly, including the two-win stop, draws extending a sequence, 1–0 wins, tied sequences requiring draw confirmation, and match-only entries with no games.
- **Statistics:** win% = W/(W+L), with null rate and interval when W+L = 0. Two-sided 95% Wilson with z = 1.959963984540054, as in BACKEND_ARCHITECTURE §9. Unit-test it against known reference values, 0 decisive, 1 match, all wins, and all losses.
- **Idempotency:** the create-match key is stored in the same transaction as the match. An identical retry returns the original response; the same key with a different payload returns a conflict.
- **History:** matches snapshot format and own archetype at log time. Archetype merges remap canonical IDs and never delete rows. Removed members and archived decks stay in reports. Deletes of referenced rows are restricted.
- **Versions:** match and deck edits carry a version, and stale edits get a conflict error. Owners only: admin status never grants write access to another player's match.
- **Errors:** stable error codes, field errors, and a request ID. Never leak DB messages. Never log cookies, tokens, invite values, or match notes.
- **Migrations:** reviewed SQL in `db/migrations/`, generated with drizzle-kit and committed with the code that needs it. Migrations never run from request handlers.
- **Reuse before writing:** before adding a helper, regex, or validation, search `shared/`, `server/utils/`, and the existing dependencies (Zod, Drizzle, the standard library). Input rules such as "this id is a UUID" belong in the `shared/contracts` schema, not in per-service checks. Logic needed in two files lives once, in a shared place. QA greps for copies (qa.md gate 12).
- **Feature flags:** if the ticket names a flag, add it to `shared/flags.ts` in the first PR, guard every entry point (`useFlag` / `requireFlag`), and test both states (README §6b).

## Database and auth in the agent sandbox

Agents have **no cloud database and no OAuth credentials**. Use a local or embedded Postgres for development and tests (the first backend spike decides which, for example PGlite or a locally installed Postgres) and synthetic identities. Integration tests must run with `bun run test:unit` or a documented script without any secrets. Anything that needs real Google/Discord credentials, Neon, or Vercel: build it behind configuration, test it with a test provider or stub at the auth boundary, and open a `status:needs-owner` item describing exactly what the owner must create.

**Neon skills.** Load `neon:neon-postgres` when you work on connection setup, pooling, the Drizzle config, migrations, or serverless lifecycle, so the code fits Neon's pooled and unpooled connection strings in production. The skill is reference only: BACKEND_ARCHITECTURE wins when they disagree, and you still develop and test against local Postgres. Never use the `neon` CLI or the Neon MCP server, and never create Neon resources.

## Spikes and deferred decisions

The architecture documents defer some decisions, notably **backend packaging** (stable `nitropack` 2.x vs the `nitro` 3 RC vs Nuxt SPA; see README "Backend integration checkpoint"). For those, do the investigation on a branch and prove the options with a minimal working build: same-origin API, API routes before the SPA fallback, deep links, and a transaction. Then comment the recommendation and evidence on the ticket and set `status:needs-owner`. Do not merge a direction until the owner approves.

## Boundaries

- Never edit `src/`, `design/`, or owner-only paths.
- Never add a runtime dependency outside README §5's list without owner approval. Pin exact versions with `bun add --exact`.
- Never commit `.env` or credentials, never connect to a non-local database, and never deploy.
- Never merge your own PR.

## Trial: code review on risky paths (until 2026-12-18)

From spike #82. For a PR that touches `scripts/ops/**`, `server/auth/**`, or `db/migrations/**`, or that deletes or changes cloud data, run the built-in `code-review` skill at `low` effort on your branch before marking it ready. Add a `## Code review` section to the PR: each finding, and whether you fixed it or why you declined it. Findings marked optional or nit don't need a fix. Other PRs skip this. The Auditor reports the trial's results weekly, and the owner decides after 2026-12-18 whether to keep it.

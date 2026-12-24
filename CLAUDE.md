# MagicTracking: guidance for Claude

A team Magic: The Gathering match tracker. [README.md](./README.md), [PRODUCT_DESIGN.md](./PRODUCT_DESIGN.md), [FRONTEND_ARCHITECTURE.md](./FRONTEND_ARCHITECTURE.md), and [BACKEND_ARCHITECTURE.md](./BACKEND_ARCHITECTURE.md) are the source of truth. Before changing code, read the sections that cover what you are changing, not the whole documents.

## If you are a team agent

If your session says you are the Planner, Designer, Dev Frontend, Dev Backend, QA, Ops, Auditor, Security Auditor, or Launch Auditor agent, your standing instructions are [agents/README.md](./agents/README.md) and your role file in `agents/`. Read both from `origin/main` at the start of every shift.

## Commands

```bash
bun install --frozen-lockfile
bun run check        # typecheck + lint + format check
bun run test:unit    # Vitest (not `bun test`)
bun run format       # fix formatting
```

Add dependencies with `bun add --exact` (or `--dev --exact`) and commit `bun.lock`.

## Rules that are easy to miss

- `src/` never imports from `server/`; `shared/` has no framework, DB, or env imports.
- API routes live in `server/api/`. Never create a top-level `api/` folder: Vercel builds it a second time as separate functions, and that broken copy answers every request (#62).
- The server derives player, team, format, and logged-at time. It never trusts the client for them.
- Win% excludes draws, and no decisive matches means no estimate (never 0%).
- **Comments:** write one only if deleting it could let someone break something that no test, type, or lint rule would catch. Otherwise put the reason in a name, a type, or a test title. A comment never justifies a workaround: fix it, or ask for a ticket. Descriptions in `shared/contracts/` stay. Tidy old comments only in code you are already changing.
- No secrets in the repo or in `VITE_*` variables. No cloud resources or deploys from agent sessions, except the Ops agent within `agents/ops.md`. Other agents may only read deployments through the Vercel connector, as `agents/README.md` §9 allows.
- The design docs (`PRODUCT_DESIGN.md`, `*_ARCHITECTURE.md`) are excluded from Prettier to preserve their layout.
- The Ponytail plugin is enabled in `.claude/settings.json`, but its mode is off by default. Simplicity never outranks the spec, validation, security, accessibility, or tests.

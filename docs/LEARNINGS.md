# Learnings

Short facts that cost an agent real time and would surprise the next shift. Rules for this file are in [agents/README.md §8d](../agents/README.md#8d-learnings). Keep the whole file under about 80 lines: one line per entry, the fact, why it matters, and a link.

Not here: secrets, resource IDs, anything already in the runbook (`docs/ops/RUNBOOK.md`) or the architecture docs, and rules (those live in `agents/**` and `CLAUDE.md`).

## Everyone

- Vancouver stays on UTC−7 all year (BC dropped the clock change), so 20:53 Vancouver is 03:53 UTC. Don't treat it as PST.
- Screenshots on issues and PRs: the `github.com/user-attachments/...` links return 403 from agent sessions. Get the comment with `-H 'Accept: application/vnd.github.full+json' --jq .body_html`, take the `private-user-images.githubusercontent.com` `src` (a signed URL that lasts a few minutes, so replace `&amp;` with `&`), `curl` it to a file, then Read the image.

## Planner

## Designer

## Dev Frontend

- Vite/Rollup runs a chunk's static imports before the entry's own code, so a side-effect module imported only by `main.ts` runs after every shared chunk. Zod builds its JIT check when schemas are created, so its config must ride in the shared chunk (imported from `src/lib/api.ts` too) (#240).
- Previews have no sign-in: OAuth needs fixed callback addresses, so real sign-in is only tested on staging (#147).
- `.mt-sr-only` text is absolutely positioned: inside an `overflow-x: auto` table wrapper that isn't `position: relative`, it escapes the wrapper and widens the whole page at 390px. Give scroll wrappers `position: relative` (#160).

## Dev Backend

- Postgres 18 (what Neon runs) reports a blocked `RESTRICT` delete as SQLSTATE 23001, not 23503. Match both in tests (#133).
- h3 `console.error`s any unhandled thrown error in full, and Drizzle's `DrizzleQueryError` message includes the query params (match notes, emails); the request-ID middleware rethrows everything as a handled `HTTPError` for that reason (#244).
- h3 drops prepared headers (including `x-request-id`) from a handler-returned `Response` with status ≥ 400; set them on that `Response` yourself (#244).

## QA

## Ops

- `neon branches create --parent <timestamp>` always branches from the default (production) branch; for a point-in-time copy of another branch, call the API with `parent_id` + `parent_timestamp`. Agent sandboxes can't resolve Neon database hosts, so `psql` fails; `neon diff` (schema) works through the API. (#233)

## Auditor

## Security Auditor

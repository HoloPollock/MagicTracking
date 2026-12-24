---
name: mt-pre-ready
description: MagicTracking's pre-ready checklist. Run it on your own branch right before marking a PR ready for QA (after the Ponytail review, and after the Vue expert review on frontend PRs). It catches the rule and checklist misses that caused most QA send-backs. Used by Dev Frontend, Dev Backend, Ops, and the Designer.
---

# MagicTracking pre-ready checklist

Run this on your branch right before you mark the PR ready. It mirrors the QA gates in `agents/qa.md`, so a miss here is a send-back later. Check each line yourself (no subagent needed), fix anything that fails, then paste the result into the PR body under `## Pre-ready checklist`: tick each item that applies, and mark the rest `n/a` with a few words saying why.

## Every PR

- [ ] **Up to date:** `git fetch origin && git merge origin/main` merges cleanly. Re-run the checks after the merge (lockfile conflicts were the top mechanical send-back).
- [ ] **Checks pass on the merged result:** `bun install --frozen-lockfile`, `bun run check`, and `bun run test:unit` (plus e2e if you touched routes or pages).
- [ ] **Dependencies:** `bun audit` is clean, and any new dependency is exact-pinned and named in the architecture docs (README §5).
- [ ] **No owner-only paths in the diff** (`agents/**`, `CLAUDE.md`, `.github/**`, `.claude/**`, `scripts/agents/**`), unless the ticket is an owner-approved change to them.
- [ ] **PR body:** it opens with a plain-language `## Summary` that matches what the PR now does. It has the `## Ponytail review` section (developer PRs) and the `## Vue expert review` section (frontend PRs), and the ticket's acceptance checklist with how you verified each item.
- [ ] **Scope:** only what the ticket asks for, with no unrelated changes.
- [ ] **Learnings:** if something cost you real time, it's added as a one-line entry to your section of `docs/LEARNINGS.md` (README §8d).

## Code and tests (Dev Frontend, Dev Backend, Ops scripts)

- [ ] **Every guard, validation, and error path has a test that fails without it.** Mentally delete the guard: would a test go red? If not, add one.
- [ ] **No leftover test escapes:** no `--passWithNoTests`, `.only`, `.skip`, or commented-out assertions.
- [ ] **Every API path the code calls exists on `main`** (or the ticket says it's stubbed, and the e2e stub is in this PR).
- [ ] **Reuse before writing (QA gate 12):** nothing hand-rolled that Zod, the standard library, or `shared/` already provides, and no helper or check copied into several files. `git grep` for your new helper's logic before adding it.
- [ ] **Comments and contracts (QA gate 12):** every new comment passes `CLAUDE.md`'s comment rule, there is no `shortcut:` comment, and no contract field was loosened so that old test data passes.
- [ ] **Server derives** player, team, format, and logged-at time, and never trusts the client for them. **Win%** excludes draws and shows no estimate with no decisive matches (`CLAUDE.md`).
- [ ] **No secrets, tokens, real personal data, or `VITE_*` secrets.** Logs don't include cookies, tokens, emails, or notes.

## Destructive or cloud-facing scripts (Ops)

- [ ] **Fail safe:** any error (API failure, an unexpected response, a missing value) stops the script without deleting or changing anything. Treat "unknown" as "keep".
- [ ] **A dry run is the default**, and the dry-run output is pasted in the PR.

## UI (Dev Frontend, Designer)

- [ ] **Every state the mockup shows** is built or mocked (loading, empty, error, and success). Screenshot each one at 390px and 1280px, compare it with the mockup, and tick it by name in the PR.
- [ ] **Production build under the real CSP** (Dev Frontend): `bun run test:e2e` passes. It runs the built app, and `csp.spec.ts` applies `vercel.json`'s CSP; if you added a page or a library, make sure that spec visits it.
- [ ] **Mockups** (Designer): every rule in the Notes is visible in the matching state's screenshot, and the copy uses nothing from the "Don't use" column of DESIGN_SYSTEM.md §8.
- [ ] **Keyboard-only use works:** visible focus, Escape closes menus and sheets, and the current page is marked with `aria-current`. There's no horizontal scroll on mobile.

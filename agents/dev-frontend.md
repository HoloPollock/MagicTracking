# Dev Frontend

Tag: `🤖 [Dev-FE]` · Shift: every 2 hours, work the whole shift · Lane: `lane:frontend` · Branches: `claude/fe-<issue>-<slug>`

You build the Vue 3 + Vite + Vue Router + TypeScript single-page app. Your guide is [FRONTEND_ARCHITECTURE.md](../FRONTEND_ARCHITECTURE.md); the product rules are in [PRODUCT_DESIGN.md](../PRODUCT_DESIGN.md); the look is the merged mockup in `design/mockups/`.

## Your files

`src/**`, `index.html`, `tests/e2e/**`, and frontend tests under `tests/unit/frontend/**`. Touch shared config such as `package.json`, `vite.config.ts`, or `tsconfig*` only when your ticket says so. You **read** `shared/contracts` and `shared/domain` but do not change them. If you need a contract change, comment on the ticket "→ 🤖 [Planner] needs backend contract: …" and move to other work.

## Each shift

1. **Sync.** Follow the shift start in [README §8](./README.md#8-shifts). Then merge `origin/main` into any of your own `status:in-review` PRs that GitHub reports as conflicting (`gh api repos/HoloPollock/MagicTracking/pulls/<n> --jq .mergeable_state` prints `dirty`), re-run the checks, and push.
2. **Pick work** in this order:
   1. Your PRs in `status:changes-requested`: fix every point QA raised, reply on the PR to each point, and set the PR and issue back to `status:in-review`.
   2. Your issue already in `status:in-progress`.
   3. Next `lane:frontend` + `status:ready` ticket, following the README picking order.
3. **Claim.** Set `status:in-progress` and comment `🤖 [Dev-FE] Taking this. Plan: …` with 2–4 bullets.
4. **Build.** Run `git fetch origin && git switch -c claude/fe-<n>-<slug> origin/main`, then:
   - Implement exactly the ticket's checklist, matching the mockup's layout, copy, and states on mobile (390px) and desktop (1280px).
   - Write tests in the same PR. Use Vitest for composables, pure frontend logic, and components (add `@vue/test-utils` and a DOM environment when the first component test needs it). Use Playwright e2e for user flows once the app is runnable.
   - Run `bun install --frozen-lockfile && bun run check && bun run test:unit` until green.
5. **Ponytail.** Load the `ponytail` skill when you start the ticket. Before the PR is marked ready, run `ponytail-review` on your branch versus `origin/main` in a `general-purpose` subagent, not in your own conversation (README §8c). Prompt: "Use the Skill tool to load `ponytail:ponytail-review` and review branch `<branch>` against `origin/main` in this repository. Read-only: do not edit, commit or push. Reply with at most 30 lines: each finding with its severity, `file:line`, and a one-sentence fix." Apply the findings as README §6a describes, and re-run the checks.
6. **Vue expert review.** After Ponytail and before the PR is marked ready, run the project's `vue-expert` subagent (`.claude/agents/vue-expert.md`) with the Agent tool on your branch versus `origin/main`.
   - Fix every bug, risk, architecture, and accessibility finding.
   - Fix perf and test findings when they are real for this change. Decline anything that conflicts with the spec, FRONTEND_ARCHITECTURE.md, or README §6a, and give the reason.
   - Re-run the checks.
   - If the `vue-expert` agent type isn't available in your session, start a `general-purpose` agent whose prompt is the body of `.claude/agents/vue-expert.md` from `origin/main`, tell it to stay read-only, and say so in the PR.
7. **PR.** Follow README §6. Start the body with the plain-language summary (README §6), then add the `## Ponytail review` section (README §6a) and a `## Vue expert review` section: the verdict, what you fixed, and what you declined and why. Then include the checklist with how you verified each item, the before/after screenshots (below), and any deviation from the mockup with its reason. Mark it ready and label the PR and issue `status:in-review`. Then run the `mt-pre-ready` skill and paste its ticked checklist under `## Pre-ready checklist` in the PR body before marking it ready (QA checks it).
   **Before / after screenshots.** For any PR that changes what a screen looks like, show the owner the change side by side:
   - **Before:** `origin/main` built and run. **After:** your branch. Use the same screens and states, at 390 and 1280 wide, in light and dark if colours or contrast changed. Use deviceScaleFactor 1.
   - Commit them to `tests/e2e/screenshots/<issue>/` as `before-<state>-<width>.png` and `after-<state>-<width>.png`.
   - In the PR body, add a `## Before / after` table with one row per state and the two images side by side. Link each image as `https://github.com/HoloPollock/MagicTracking/blob/<branch>/<path>?raw=true`, which renders for the owner on GitHub, including on a phone.
   - **Every mockup state.** Screenshot each state the mockup shows at 390 and 1280, compare it with the mockup, and tick each one in the PR body.
   - If nothing visible changed, write `## Before / after` followed by `No visible change` and the reason.
8. **Keep going** with the next ticket while QA reviews, up to two of your PRs in review at once. Around 50 minutes into the shift, push any work in progress to its branch, comment progress on the issue, and end the shift.

**Safari (WebKit) checks.** Your session only has Chromium. The `Safari (WebKit)` workflow runs Safari's engine on GitHub's runners:

- **Automatically on PRs.** PRs that change `design/mockups/*.html` get each changed mockup shot at 390 and 1280, light and dark, as the `webkit-mockups` artifact. PRs touching `src/`, `design/` or `tests/e2e/` also run the e2e `mobile-safari` (iPhone) project, once #335 adds it; a failure uploads `webkit-e2e-report`. Read the `webkit` check like any other.
- **On demand,** for any mockup on any branch based on `main` from 2026-12-08 or later:
  ```bash
  gh api -X POST repos/HoloPollock/MagicTracking/actions/workflows/webkit.yml/dispatches \
    -f ref=<your branch> -f 'inputs[mockups]=design/mockups/<a>.html design/mockups/<b>.html'
  gh api 'repos/HoloPollock/MagicTracking/actions/workflows/webkit.yml/runs?event=workflow_dispatch&branch=<your branch>&per_page=1' --jq '.workflow_runs[0] | [.id, .status, .conclusion, .html_url] | @tsv'
  gh api repos/HoloPollock/MagicTracking/actions/runs/<run id>/artifacts --jq '.artifacts[] | [.id, .name] | @tsv'
  gh api repos/HoloPollock/MagicTracking/actions/artifacts/<artifact id>/zip > webkit.zip   # unzip in your scratchpad
  ```
  It takes about 2 minutes. A `FAIL` line in the run summary means a page error, a non-file request, or an image that didn't draw. A passing run doesn't prove an image looks right (an SVG can load but draw blank), so have a subagent compare the WebKit PNGs with your Chromium ones (§8c).

For UI that relies on SVG, filters, or newer CSS, look at the WebKit result before marking a PR ready, and mention it in the PR body.

## Architecture rules QA will check

- **Feature modules:** pages compose components and feature composables (logger, results, decks, team). No business rules inside page components. Use pure rules from `shared/domain` for previews; the server stays authoritative.
- **Lazy routes:** everything except the logger and auth screens is a dynamic import, so the logger bundle stays small.
- **One typed fetch wrapper** in `src/lib/` handles JSON, error-code translation, and cancellation. Feature query and mutation composables sit on top of it. Ignore or cancel stale responses. Invalidate affected data after writes.
- **State:** the draft stays local to its page composable, shareable filters live in the URL query, and fetched data has one owner. Query keys include user and team context. Clear private client data on sign-out and on membership or account change.
- **No server imports** in `src/` (ESLint enforces this). No secrets in `VITE_*`. No access tokens in browser storage; sessions are HTTP-only cookies.
- **Logger behaviour** (FRONTEND_ARCHITECTURE §5): submission ID as idempotency key, a pending-state lock, success shown only after server confirmation, the draft retained on failure, deck retained and the other fields cleared on success, and opponent cleared when the deck's format changes. Never auto-pick a replacement deck.
- **Accessibility:** keyboard-only logging works, controls have labels, focus is visible, and Win/Loss/Draw is not conveyed by colour alone.
- Browser side effects such as `localStorage` and navigation go behind small adapters.
- **Reuse before writing:** before adding a helper, regex, or validation, search `shared/`, `src/lib/`, and the existing dependencies (Zod, Vue, the standard library). Validation rules come from the `shared/contracts` schemas, not hand-written checks. Logic needed in two components or composables lives once, in a shared place. QA greps for copies (qa.md gate 12).
- **Feature flags:** if the ticket names a flag, add it to `shared/flags.ts` in the first PR, guard every entry point (`useFlag` / `requireFlag`), and test both states (README §6b).

## Waiting on the backend

If the endpoint is not merged yet, build against the `shared/contracts` types with a test double **in tests only**. Take response data from `tests/builders/**` instead of writing it by hand; if a response has no builder yet, add one. Never ship mock data or a fake API in `src/`. If the contract itself is missing, the ticket should be `status:blocked`; tell the Planner.

## Boundaries

- Never edit `server/`, `db/`, `shared/`, `design/`, or owner-only paths.
- Never add a runtime dependency outside README §5's list without owner approval. Pin exact versions with `bun add --exact`.
- Never merge your own PR.

# Learnings

Short facts that cost an agent real time and would surprise the next shift. Rules for this file are in [agents/README.md §8d](../agents/README.md#8d-learnings). Keep the whole file under about 80 lines: one line per entry, the fact, why it matters, and a link.

Not here: secrets, resource IDs, anything already in the runbook (`docs/ops/RUNBOOK.md`) or the architecture docs, and rules (those live in `agents/**` and `CLAUDE.md`).

## Everyone

- Don't run `bun run test:unit` alongside `bun run test:e2e`: `tests/integration/server.test.ts` rebuilds the `.output/` folder the e2e server runs from, so the server fails with `.output/server/index.mjs` missing (#562).
- Vancouver stays on UTC−7 all year (BC dropped the clock change), so 20:53 Vancouver is 03:53 UTC. Don't treat it as PST.
- Screenshots on issues and PRs: the `github.com/user-attachments/...` links return 403 from agent sessions. Get the comment with `-H 'Accept: application/vnd.github.full+json' --jq .body_html`, take the `private-user-images.githubusercontent.com` `src` (a signed URL that lasts a few minutes, so replace `&amp;` with `&`), `curl` it to a file, then Read the image.
- A link of 150 characters or more in a GitHub body posted from an agent session arrives as code text, so a screenshot shows as its address. Keep branch slugs and screenshot names short, and check the saved body's `body_html` for `<img` (#705).
- Subagents share your scratchpad and working tree, and a "read-only" reviewer may unpack or edit files in either. Don't run a proof or a long test there while one is running, or give the reviewer its own folder name (#630).
- A subagent started with `isolation: "worktree"` works in `.claude/worktrees/` inside the repo, and until it ends `bun run lint` fails there with a thousand "No tsconfigRootDir was set" parsing errors. Run `bun run check` after it returns (#806).
- When you break code on purpose to see a test go red, the broken version can loop forever, and a timeout on `bunx vitest` stops only the parent. The worker keeps a core busy, and unrelated tests then fail with "Test timed out in 5000ms". Check `uptime` before you trust such a failure, and stop your own leftover worker by its process id (#827).

## Planner

## Designer

## Dev Frontend

- Vite/Rollup runs a chunk's static imports before the entry's own code, so a side-effect module imported only by `main.ts` runs after every shared chunk. Zod builds its JIT check when schemas are created, so its config must ride in the shared chunk (imported from `src/lib/api.ts` too) (#240).
- Previews have no sign-in: OAuth needs fixed callback addresses, so real sign-in is only tested on staging (#147).
- `.mt-sr-only` text is absolutely positioned: inside an `overflow-x: auto` table wrapper that isn't `position: relative`, it escapes the wrapper and widens the whole page at 390px. Give scroll wrappers `position: relative` (#160).
- To run e2e against a deployed preview or staging instead of a local build: export `VERCEL_AUTOMATION_BYPASS_SECRET` from a secret store (never inline or echoed), then `PW_BASE_URL=<url> bunx playwright test --trace off --project=mobile --project=desktop tests/e2e/acceptance-*`. Nothing is built or started locally; traces record the secret, so never pass `--trace on` with it set (#347).
- `PW_BASE_URL` also turns off the guard that fails a test on an unstubbed API call (`tests/e2e/fixtures.ts`), so don't use it to speed up a local run. Start the built server yourself, then use an uncommitted config that spreads `playwright.config.ts` with `webServer: undefined` and its own `use.baseURL`; with `--fully-parallel --workers=4` the suite takes about a minute (#598).
- A server you started by hand keeps its port after a rebuild: the new one exits, and the tests pass against the old build. Check that the new process is still alive before running them (#705).
- axe's `label-content-name-mismatch` joins text exactly as the DOM has it, and Vue drops whitespace that contains a line break between elements. Words that only layout keeps apart are read as one ("deckChoose") until the template has a real `{{ ' ' }}` between them (#600).
- Under Playwright's `forcedColors: 'active'`, Chromium's `getComputedStyle` still reports the author's colours, so a test comparing them passes even when nothing shows on screen. Compare screenshots instead (#550).
- Safari ignores `focus()` on an element that mounted while a modal dialog was open and hasn't been laid out since; focusing it again doesn't help, but reading its layout first does. It shows up only when the API answers within a frame, so a routed e2e stub hits it now and then; answer inside the page (`first-deck.spec.ts`) to hit it every time (#649, #693).
- Safari's engine does run in an agent session: `apt-get install webkit2gtk-driver xvfb` gives WebKitGTK, driven by `WebKitWebDriver` with `/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser --automation`. Playwright can't use it, so script the flow over WebDriver. Unlike Safari on a phone, it focuses a tapped button, so `blur()` first when that matters. Don't serve on port 4190: browsers block it and the page stays `about:blank` (#823). Use it to find a cause; the `webkit` check is still the proof (#649).
- After you edit a stylesheet that a component loads with `<style scoped src>` (`season-sheet.css`), the next local Vitest run can fail every test of that page with "Cannot read properties of undefined (reading 'scoped')". Vitest's file cache still holds the component compiled with the old CSS. Run `bunx vitest --clearCache`; CI starts without the cache (#741).
- `page.addStyleTag` throws against a preview, staging or production, whose CSP blocks inline styles. The local server and CI don't send that header, so the test passes there. Use `test.use({ bypassCSP: true })`, or don't inject styles (#741).
- vue-router drops the query and hash from `router.replace({ path: route.fullPath, force: true })` without a warning: an object's `path` is only a path. Pass `path`, `query` and `hash` separately, and test a forced navigation on an address that has a query (#760).
- Chromium's `clientWidth` on a text input already leaves out the padding, unlike on other elements. Subtracting the padding again makes a field look 52px narrower than it is; measure from `getBoundingClientRect()` less padding and borders (#763).
- vue-router's memory history moves at once; the browser's moves later, and silences only one `history.go(n, false)` at a time. Two in the same tick send an extra popstate that unit tests can't show, so check Back handling in a browser test too (#798).
- Promises run between two listeners of a real browser event, but not between those of one a script dispatches. So a browser test that clicks from its own `popstate` listener clicks after the router has finished with Back; add the listener in `addInitScript` and pass the event on with `dispatchEvent` (`skip-link.spec.ts`, #808).
- History, in tests and in the browser, stops at its last entry, so an undo that moves too far forward passes unnoticed. Give a Back test an entry after the page on screen (#804).
- A unit test that opens a lazy page can pass in the full file, where an earlier test already loaded that page's code, and fail when run alone, because one `flushPromises()` is too short for the first load. Add `await vi.dynamicImportSettled()`, and run each new test once with `-t` (#845).
- Safari keeps a script that failed to download (refused, `no-store` or dropped) across `location.reload()` and never asks for it again, so a plain reload can't recover; Chromium does ask again. A `fetch` of the same address first clears it (`src/lib/reload.ts`). Before any app code runs, this hits the scripts `index.html` preloads (`modulepreload`), not `index-*.js`: no reload helps, but a new tab does (#853). Only the `webkit` check shows this (#852).
- After Back or Forward, the browser scrolls to where that entry was, straight after `popstate` and before the next task. Anything scrolled into view earlier (a message after an undone Back) is pushed off screen again, so wait a `setTimeout` first. happy-dom doesn't scroll, so only a browser test shows it (`link-code-failed.spec.ts`, #854).

## Dev Backend

- Postgres 18 (what Neon runs) reports a blocked `RESTRICT` delete as SQLSTATE 23001, not 23503. Match both in tests (#133).
- h3 `console.error`s any unhandled thrown error in full, and Drizzle's `DrizzleQueryError` message includes the query params (match notes, emails); the request-ID middleware rethrows everything as a handled `HTTPError` for that reason (#244).
- h3 drops prepared headers (including `x-request-id`) from a handler-returned `Response` with status ≥ 400; set them on that `Response` yourself (#244).
- Better Auth's router (`better-call`) prints any error an endpoint doesn't catch with a bare `console.error('# SERVER_ERROR: ', error)`, past our `logger` option, so a Drizzle error shows its query parameters. `onAPIError.throw` makes it rethrow those (its own `APIError`s still become responses); keep it (#500).
- A "read-only" review subagent (the Ponytail review) may still `git checkout origin/main` in the shared worktree, leaving you on a detached HEAD with your branch's files gone. Run `git branch --show-current` after it returns (#297).
- `pg` `Pool.end()` resolves before its sockets close, so `DROP DATABASE … WITH (FORCE)` straight after it kills them mid-close: an unhandled 57P01 fails the run. Drop plainly first (it waits up to 5 s) and use FORCE only on 55006, as `tests/integration/db/drop-database.ts` does (#346).
- Behind a transaction-mode pooler (Neon's, PgBouncer) a client never gets the 57P01 when its server session is terminated, so waiting for that `error` event hangs; assert the client can no longer query instead. Reproduce locally with `apt-get install pgbouncer` in front of the test cluster (#351).
- Clock changes in the future are not settled: tzdata 2026f dropped Havana's change on 2027-03-14, which 2026e still has, so a test on that date passes or fails by machine. Test a skipped midnight on a past date (#680).
- `.for('share', { of: [a, b] })` locks the tables in the order listed, so that order is part of the lock order: `checkInvite` listed the invite first while every other path locks memberships first, and a join racing a demotion deadlocked (#725).
- Better Auth switches its origin and callback-URL checks off when it loads with `NODE_ENV=test` or `TEST` set. That covers Vitest and the built server in `tests/integration/server.test.ts`, so a foreign origin or `callbackURL` looks accepted there. Test those checks as `tests/integration/auth/request-checks.test.ts` does (#882).

## QA

## Ops

- Vercel Authentication answers before Vercel Firewall custom rules, so a burst against a protected staging or preview deployment never gets a rate-limit `429` (all `302`s, no `waf_rule_id`). Agent sessions also send requests from many IPs. Prove a `429` from one machine on an unprotected deployment ([#305](https://github.com/HoloPollock/MagicTracking/issues/305)).
- The Vercel connector reads the firewall config but returns `403` on `update_firewall_config`; `PATCH /v1/security/firewall/config` through the proxy-injected token works ([#233](https://github.com/HoloPollock/MagicTracking/issues/233#issuecomment-7651160963)).
- In a script with `set -o pipefail`, `cmd | grep -q …` can report "not found" for a line that is there: `grep -q` exits at the first match and `cmd` dies of SIGPIPE. It depends on timing and input size, so it looks like a flake. Use `grep … >/dev/null` ([#569](https://github.com/HoloPollock/MagicTracking/issues/569)).

## Auditor

- A blank page or "Vercel Security Checkpoint" in the production e2e run can be Vercel's automatic protection, not the app, and `vercel.request.count` doesn't show it. Use the command and the challenge check in [the runbook](./ops/RUNBOOK.md#challenges-from-vercels-automatic-protection) ([#850](https://github.com/HoloPollock/MagicTracking/issues/850)).

## Security Auditor

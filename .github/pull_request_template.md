🤖 [Role]

## Summary

<!-- For the owner, in plain language, 2–5 short sentences: what someone can now do (or what was fixed/designed), why it matters, and anything the owner should know or decide. No file paths or jargon. Keep it up to date if the PR changes. -->

Closes #

## What changed

<!-- 2–5 bullets. -->

## Personal data

<!-- New DB column, stored JSON field, cookie, or log field that holds personal data (docs/privacy/DATA_DECISIONS.md §1)? Add its row to that file in this PR and paste it here. Otherwise write "None" and why. -->

## Ponytail review

<!-- Developers: what /ponytail-review found and what you simplified or fixed; findings you declined and why (README §6a). -->

## Vue expert review

<!-- Frontend PRs: the vue-expert verdict, what you fixed, and what you declined and why (dev-frontend.md step 6). Delete this section for other lanes. -->

## Acceptance checklist

<!-- Copy the issue's checklist and say how you verified each item. -->

- [ ] … — verified by …

## Checks run locally

```text
bun install --frozen-lockfile
bun run check
bun run test:unit
```

<!-- Paste the summary lines. Add e2e/integration commands when they exist. -->

## Red-before-green

<!-- Developers: any new test that already passes without your change (GREEN-ON-BASE from scripts/ops/red-before-green.sh), and why that's fine: refactor, test-only PR, or already-correct edge case. Otherwise write "None". -->

## Before / after

<!-- UI changes: before (origin/main) and after (this branch), side by side, 390px and 1280px, plus dark mode if colours changed.
Link images as https://github.com/HoloPollock/MagicTracking/blob/<branch>/<path>?raw=true. Note any deviation from the mockup and why.
No visible change? Write "No visible change" and why. -->

| State | Before | After |
| ----- | ------ | ----- |
|       |        |       |

## Notes for QA

<!-- Migrations, new dependencies (and the approval if one was needed), API examples, known limitations. -->

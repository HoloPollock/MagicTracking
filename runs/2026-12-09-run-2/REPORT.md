# MagicTracking security audit: run 2 (2026-12-09, pre-launch)

## 1. Run facts
- **Trigger:** pre-launch audit requested by 🤖 [Launch] on #306, up to `7b01cf6`. It counts as this week's weekly audit.
- **Profile:** `quick`. Scope: whole repository. Source ref: `7b01cf6fce9aa604154eb1cda9fc8a3070a38d44` (origin/main, clean).
- **Budget:** 25 agent invocations; 16 spent:
  - 4 reconnaissance;
  - 10 hunters in one wave;
  - 1 final critic;
  - 1 verifier, which merged Phases 3 and 5.
- **Execution:** sandboxed source-and-local only. No target code ran: `node_modules/` is absent and installing is forbidden, and read-only mounts plus disk/memory limits could not be proven. Every check is source review. Nothing deployed or live was contacted.
- **Prior runs:** run 1 (`926451c`, quick) had 0 confirmed, 0 needs_validation, and 0 rejected records, so nothing was carried. Its two deferred units were both covered this run: GET access/decks/bootstrap, and the request pipeline plus migrations. Changed-source units were re-hunted.
- **This is a partial pass** (quick profile). Deferred:
  - archetype + invite create/list/delete (unchanged since run 1, where it was covered; the critic asked for a re-run);
  - health, health/db, sign-in-error, and me/preferences routes (critic);
  - SPA `/join#token` fragment handling and the `vercel.json` header claims (critic).

## 2. Posture
No confirmed vulnerability. Authorization is derived from the database on every request, and every team-scoped read and write is bound to the viewer's team, with owner checks under row locks. The invite and join flow, cron purge, feature flags, erasure CLI, and public-PR workflows each hold their stated invariant in source. One deployment-dependent lead remains: three Neon-key workflows rely only on GitHub environment branch policy.

## 3. Confirmed findings
None.

## 4. Confirmed finding detail
None.

## 5. NEEDS VALIDATION
| Lead | Repository trace | Blocker | Local next step | Owner-observed check |
|---|---|---|---|---|
| `ci-neon-key-dispatch-workflows-lack-main-ref-guard`: migrate, bootstrap-admin, and set-flag run dispatched-branch code with NEON_API_KEY and have no in-source main guard | `.github/workflows/migrate.yml:14` → `:39` → `:53` → `:63`; also `bootstrap-admin.yml:35`, `set-flag.yml:45`; compare `erase-member.yml:42`, `neon-integration.yml:22` | Environment deployment-branch policy, and whether the two environments share one key, are hosted settings | none (source-only) | Settings → Environments → preview-dev and production: deployment branches must be main only, with no wildcards. Confirm there is no repository- or organization-level NEON_API_KEY. **Already answered:** the owner's screenshots of 2026-12-08 (#107, `gha-neon-key-scope`) show both environments limited to main and the key held only as an environment secret, so the boundary holds today. |

## 6. Hardening notes (not findings)
- Add a job-level `github.ref == 'refs/heads/main'` guard to `migrate.yml`, `bootstrap-admin.yml`, and `set-flag.yml`. This removes the lead above whatever the hosted policy is.
- Use a separate, least-privilege Neon key for preview-dev. Enable required reviewers on the production environment, which became possible when the repo went public. SHA-pin actions in jobs that hold the key.
- `rules.yml` runs the PR's own `scripts/agents/pr-rules.sh`, so a PR can relax its own advisory team-rule check. Run it from the base ref, or use CODEOWNERS.
- `isTestModeEnabled` relies on `NODE_ENV` and `VERCEL_ENV`. Consider refusing `AUTH_TEST_MODE` unless `BETTER_AUTH_URL` is local http. Tighten `callback/[a-z]+` to `(google|discord)`.
- `CRON_SECRET` has no minimum length. `withVerifiedTls` leaves a URL with no `sslmode` unchanged.
- `mt_join` is neither single-use nor user-bound. The invite is re-validated at redemption, so this gives no privilege gain.
- Before multi-team or real flags ship, add a partial unique index on `membership(user_id)` where `status='active'`, and a two-team flag-isolation regression test.

**Positive patterns:**
- `resolveMembership` reads the DB on every request.
- `lockOwnMatch`/`lockOwnDeck` use FOR UPDATE.
- Mutations are bound to same-origin and fail closed.
- The cron secret is compared in constant time and fails closed when unset.
- Composite FKs enforce team consistency.
- Workflow event text is passed through env only.
- `qa-dispatch` checks `head_repository`.

## 7. Coverage summary
13 ledger units: 9 covered, 1 candidate (resolved as needs_validation), 0 blocked, 3 deferred (1 prior_covered_same_source, 2 quick_profile_final_critic). The final critic accepted two missing units and recorded one reassignment, all deferred under the quick profile. Excluded companions: RESOURCE-EXHAUSTION, AI-AND-LLM, DESKTOP-MOBILE, MEMORY-SAFETY, PROTOCOLS-RPC (no such surfaces). This run does not claim complete coverage.

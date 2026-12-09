# Needs validation: run 2

## ci-neon-key-dispatch-workflows-lack-main-ref-guard

**Boundary.** A write-access principal pushes a branch and dispatches a workflow from it. The question is whether code from that branch can run with `NEON_API_KEY`, which can mint connection strings for the dev and production databases. The write-access principal is the owner account, which the scheduled agents also use. Lane agents are forbidden by protocol from editing `.github/**`.

**Source trace.**
1. Entry point: `.github/workflows/migrate.yml:14` (`on.workflow_dispatch`). There is no ref filter.
2. `migrate.yml:39`: the environment comes from `inputs.target`, and there is no job-level ref guard.
3. `migrate.yml:53`: checkout of the dispatched ref, then `bun install --frozen-lockfile` (`:58`) and drizzle-kit run branch-controlled files.
4. Sink: `migrate.yml:63`. The connection string is resolved with the key and exported to env.

The same pattern appears in `bootstrap-admin.yml:42-49` and `set-flag.yml:52-59`.

**Evidence.** `erase-member.yml:42` and `neon-integration.yml:22` carry the `refs/heads/main` guard that these three lack. `docs/harness/ARCHITECTURE.md:137` states that the environments allow only main.

**Blocker.** The environment deployment-branch policy is a hosted GitHub setting. Also unknown: whether preview-dev and production share one key, and whether a repository- or organization-level secret exists.

**Owner-observed check.** In Settings → Environments → preview-dev and production, set deployment branches to "Selected branches" with only `main` (or "Protected branches only"), and no wildcards. Confirm that no repository- or organization-level `NEON_API_KEY` exists, and record whether the two keys differ. Do not dispatch from a non-main branch to test.

**Source fix regardless of the answer.** Add `if: github.ref == 'refs/heads/main'` to the jobs in `migrate.yml`, `bootstrap-admin.yml`, and `set-flag.yml`, matching `erase-member.yml`.

**Resolution (owner-observed, recorded on #107 as `gha-neon-key-scope`, 2026-12-08).** The owner's screenshots show that `production` and `preview-dev` allow only `main`, and that `NEON_API_KEY` exists only as an environment secret. A dispatch from a non-main branch therefore cannot enter either environment, so the boundary holds today through hosted configuration. The lead stays recorded as `needs_validation` because source alone cannot show the control. Re-check it whenever environment settings change. The in-source guard above is recommended hardening, so the protection no longer depends only on a setting.

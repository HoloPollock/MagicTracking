# Needs validation, run 3 (2026-12-19)

These are prioritized leads without severity. Each is blocked on a fact that source cannot show.

## ci-neon-key-dispatch-workflows-lack-main-ref-guard

**Neon-key dispatch workflows lack an in-file main ref guard**

migrate.yml, bootstrap-admin.yml and set-flag.yml are workflow_dispatch workflows that check out the dispatched ref and execute repo code (bun install, drizzle-kit, bun CLIs) in a job that resolves a DATABASE_URL from secrets.NEON_API_KEY, including for target main (production). Unlike erase-member.yml (line 42) and neon-integration.yml (line 22), they have no job-level github.ref == refs/heads/main condition. A user with write access could dispatch a branch whose modified code or workflow file runs with the key if the hosted environment deployment-branch policy does not restrict it. The typed production confirmations are in the same job, so a modified branch could remove them. Source cannot show the hosted policy; an owner observation of 2026-12-08 says production and preview-dev allow only main, which is unverified here.

**Affected boundary:** a user with write access (or branch code they dispatch) to the production and dev database credentials.

**Claimed root cause:** Protection of the environment-only NEON_API_KEY and production database against dispatched-branch code depends solely on hosted GitHub environment deployment-branch rules; three of five Neon-key workflows omit the in-file ref guard that the other two carry.

**Source trace:**

1. `.github/workflows/set-flag.yml:8` (entrypoint, on.workflow_dispatch): A user with write access can dispatch from any branch; the job has no ref condition.
2. `.github/workflows/set-flag.yml:56` (propagation, jobs.set-flag.environment): Environment production or preview-dev is chosen from inputs.target; secrets.NEON_API_KEY is released only if the hosted environment policy allows the ref.
3. `.github/workflows/set-flag.yml:70` (propagation, checkout and bun install): Checks out the dispatched ref and runs bun install --frozen-lockfile (line 75) on its package.json and lockfile.
4. `.github/workflows/set-flag.yml:95` (sink, Run set-flag): Runs branch-controlled server/cli/set-flag.run.ts (lines 95, 97, 99) with DATABASE_URL for dev or production. Same shape in migrate.yml:70 (bunx drizzle-kit migrate) and bootstrap-admin.yml:89 (bun run admin:bootstrap).

**Verified evidence:**

- `.github/workflows/erase-member.yml:42`: Sibling job carries if: github.ref == 'refs/heads/main'.
- `.github/workflows/neon-integration.yml:22`: Sibling job carries the same guard; header line 4 says the key is environment-locked.
- `.github/workflows/migrate.yml:39`: No ref guard; production environment is chosen from inputs.target, and the typed confirm (lines 43-51) is in the same job.
- `.github/workflows/bootstrap-admin.yml:45`: No ref guard; production environment is chosen from inputs.target.

**Exact blocker:**

- GitHub environment deployment-branch policies for production and preview-dev, and whether NEON_API_KEY exists only as an environment secret rather than a repository or organization secret, are hosted settings not visible in source. The owner observation of 2026-12-08 says both allow only main; it cannot be re-observed here and no local execution is available.

**Owner-observed resolution plan:** Owner checks Settings > Environments for production and preview-dev: Deployment branches must be Selected branches with only main (no wildcard patterns), and NEON_API_KEY must exist only as an environment secret, not a repository or organization secret. Read-only settings inspection only; do not dispatch any workflow from a non-main branch. If the policy is not main-only, add if: github.ref == 'refs/heads/main' to the jobs in migrate.yml, bootstrap-admin.yml and set-flag.yml, matching erase-member.yml.

**Bounded local plan:** none applies; the deciding fact is hosted configuration.

**Status note:** an owner observation recorded on 2026-12-08 says `production` and `preview-dev` allow only `main` and `NEON_API_KEY` is an environment-only secret. Source alone cannot show that, so the lead stays recorded. Re-check it whenever environment settings change.

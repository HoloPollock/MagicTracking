# MagicTracking operations runbook

Maintained by the Ops agent (`agents/ops.md`). It records how MagicTracking runs on Vercel. **Variable names only: never values, tokens, or connection strings.**

Status (2026-12-13): the `magictracking` Vercel project is live on previews and builds production from `main` (#16). **Go-live approved** by the owner on 2026-12-12 (#306); production is migrated and configured at `https://mtgmatchtracking.net` (#233), and its first admin was bootstrapped on 2026-12-12 (see First admin bootstrap).

## Vercel account

| Item                  | Value                                                                                                                                                                                        |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Team                  | **Goodbyte** (slug `goodbyte`), confirmed by the owner on #10, 2026-12-02                                                                                                                    |
| Project               | `magictracking` (`prj_lXBCGket20WGxJudIJDGGFf0J3Qc`), the only MagicTracking project; a second one needs the owner                                                                           |
| Git repository        | `HoloPollock/MagicTracking`, production branch `main`                                                                                                                                        |
| Function region       | `pdx1` (Portland, Oregon), next to the Neon store in the same region. Moved from `iad1` with owner approval on #63 (2026-12-02)                                                              |
| Node.js               | `24.x`, matching `.nvmrc` and `package.json` `engines`                                                                                                                                       |
| Install command       | `bun install --frozen-lockfile`                                                                                                                                                              |
| Framework preset      | `nitro` (Nitro 3 RC Vite plugin, #3 option b). On Vercel, Nitro emits `.vercel/output` (Build Output API v3)                                                                                 |
| Build command         | `bun run build` (`vite build`)                                                                                                                                                               |
| Ignored build step    | Skips only `claude/security-audit-runs` (record-only branch, no `package.json`); every other branch builds. A project setting, because `vercel.json` is read from the deployed commit (#237) |
| Deployment protection | Vercel Authentication on all deployments except custom domains (`all_except_custom_domains`), so previews and `*.vercel.app` production URLs need a Vercel login                             |

The Goodbyte team also hosts unrelated live sites. Ops touches only the `magictracking` project.

## Access for the Ops agent

- **Connector:** the Vercel connector (read: teams, projects, deployments, logs).
- **CLI:** `bunx vercel@68.2.0 <command> --scope goodbyte --token proxyinjected`
  - The real token is a network secret for `api.vercel.com` on the Ops cloud environment. The proxy injects it into every request.
  - The placeholder is `proxyinjected` without a dash: the CLI rejects `--token` values that contain `-`.
  - Set `VERCEL_TELEMETRY_DISABLED=1`, because the environment blocks `telemetry.vercel.com`.
- **Token:** team-scoped to Goodbyte, with an expiry. The owner rotates it at vercel.com/account/settings/tokens and saves the new one through the Ops session's secure form.

## Environments

| Environment | Where                                                                                  | Database                                   | Who uses it                         |
| ----------- | -------------------------------------------------------------------------------------- | ------------------------------------------ | ----------------------------------- |
| Production  | `main` → production deployment at `https://mtgmatchtracking.net`                       | Neon main branch. Real data. Isolated      | The team, from go-live (2026-12-12) |
| Staging     | Vercel custom environment `staging`; deploys every push to `main`, for OAuth callbacks | Neon `dev` branch, synthetic data          | Owner and agents, auth testing      |
| Preview     | One per PR, `*.vercel.app`, behind Vercel deployment protection                        | Neon `dev` branch (shared), synthetic data | Agents (QA, Auditor), owner         |
| Development | Local `bun run dev`                                                                    | Local / embedded Postgres (decided in #4)  | Developers                          |

Preview hostnames change, so they never get production OAuth callbacks (BACKEND_ARCHITECTURE §10). Auth is tested end-to-end on staging.

### URLs

| Environment          | URL                                                                                                                                                                           | Protection                       |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| Production (`main`)  | `https://mtgmatchtracking.net` (canonical; `www` 308s to it). Also `magictracking.vercel.app` (public) and `magictracking-goodbyte.vercel.app` (behind Vercel Authentication) | Public on the production domains |
| Staging              | `magictracking-staging.vercel.app` (custom environment `staging`, #147)                                                                                                       | Vercel Authentication            |
| Preview (per branch) | `magictracking-git-<branch>-goodbyte.vercel.app` and a per-deployment `magictracking-<hash>-goodbyte.vercel.app`                                                              | Vercel Authentication            |

**Staging variables** (scoped to the `staging` custom environment only): `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`, `AUTH_EMAIL_HMAC_KEY` (own random values), `DATABASE_URL`, `DATABASE_URL_UNPOOLED` (unused, see the table below), and the owner's staging OAuth client variables. To redeploy staging without a new commit: `bunx vercel@68.2.0 redeploy <latest main deployment url> --environment staging --scope goodbyte --token proxyinjected`.

Agents check protected deployments through the Vercel connector's authenticated fetch (`web_fetch_vercel_url`), never by weakening protection.

### Variable names and scopes

| Name                    | Production |             Preview / Staging             |       Development       | Source                                                                                                                                                                                                                                                        |
| ----------------------- | :--------: | :---------------------------------------: | :---------------------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`          |     ✓      |                 ✓ (`dev`)                 |        ✓ (local)        | Production: Neon integration (pooled). Preview/Staging: Ops, piped from `neon connection-string dev --pooled`                                                                                                                                                 |
| `DATABASE_URL_UNPOOLED` |     ✓      |                 ✓ (`dev`)                 |        ✓ (local)        | **Unused: nothing reads it** (migrations get their own direct URL from `migrate.yml`). Production: Neon integration, kept because the integration owns it. Preview/Staging: Ops, piped from `neon connection-string dev`; kept for now, safe to remove (#402) |
| `BETTER_AUTH_SECRET`    |     ✓      |               ✓ (different)               |      local `.env`       | Generated by Ops, piped into `vercel env add`, never shown                                                                                                                                                                                                    |
| `AUTH_EMAIL_HMAC_KEY`   |     ✓      |               ✓ (different)               |      local `.env`       | Generated by Ops (≥32 chars, random), sent straight to the Vercel API, never shown; keys the email hash (#79, #134)                                                                                                                                           |
| `BETTER_AUTH_URL`       |     ✓      | Staging only (staging URL); Preview unset | `http://localhost:3000` | Non-secret, set by Ops. Production: `https://mtgmatchtracking.net`, set at go-live 2026-12-12 (#233, #303). Preview stays unset on purpose (below)                                                                                                            |
| `GOOGLE_CLIENT_ID`      |     ✓      |              ✓ (staging app)              |        optional         | Owner enters it                                                                                                                                                                                                                                               |
| `GOOGLE_CLIENT_SECRET`  |     ✓      |              ✓ (staging app)              |        optional         | Owner enters it; Ops never sees it                                                                                                                                                                                                                            |
| `DISCORD_CLIENT_ID`     |     ✓      |              ✓ (staging app)              |        optional         | Owner enters it                                                                                                                                                                                                                                               |
| `DISCORD_CLIENT_SECRET` |     ✓      |              ✓ (staging app)              |        optional         | Owner enters it; Ops never sees it                                                                                                                                                                                                                            |

No secret ever uses a `VITE_` prefix.

**Why Preview has no `BETTER_AUTH_URL`** (#107 `better-auth-url-prod`, checked 2026-12-08). Every preview has its own hostname, so one fixed value would be wrong for all of them, and Better Auth would reject requests from the real host as an untrusted origin. With it unset, Better Auth uses the request's host, which on a preview is the deployment's own `*.vercel.app` name behind Vercel Authentication. Previews also have no OAuth client variables (Google and Discord are scoped to staging and Production only) and no `AUTH_TEST_MODE`, so nobody can sign in on a preview, and no callback or error redirect can be sent elsewhere. Auth is tested on staging, which sets it.

### Rotating `AUTH_EMAIL_HMAC_KEY`

**When:** only after a suspected leak of the key. There is no schedule (owner decision, 2026-12-19, [#514](https://github.com/HoloPollock/MagicTracking/issues/514), option 2A). The key lives only in Vercel's sensitive variables and is never shown, and a rotation has a cost (the gap below), so rotating on a calendar adds work without removing a real risk.

**What the key does.** A member's verified provider email is stored only as a keyed hash (HMAC-SHA256 of the lowercased email). Its one job is the same-email check: someone who signed up with Google and then tries Discord with the same email is refused instead of getting a second identity.

**Who:** Ops, with the owner's go-ahead for that rotation (README §4), as for any secret change. Production, staging, and Preview each hold their own value, so rotate the environment whose key may have leaked, or all three if unsure.

**Steps** (written from the pinned CLI's help and the rollback commands above; **not rehearsed**, because no rotation has happened):

1. For each environment being rotated (`production`, `staging`, `preview`), generate the new key and pipe it straight to Vercel, never to the screen or a file:

   ```bash
   openssl rand -base64 48 | tr -d '\n' | bunx vercel@68.2.0 env update AUTH_EMAIL_HMAC_KEY \
     --environment <environment> --sensitive --yes \
     --project magictracking --scope goodbyte --token proxyinjected
   ```

   Run it once per environment, so each keeps a different value. The server refuses to start with a key shorter than 32 characters; this one is 64.

2. Check the entries by name and scope only: `bunx vercel@68.2.0 env ls --project magictracking --scope goodbyte --token proxyinjected` (without `--json`, which prints readable values) still lists one `AUTH_EMAIL_HMAC_KEY` per environment, just updated. Never pull or print the value.
3. Redeploy, because a running deployment keeps the old value: `bunx vercel@68.2.0 redeploy <current production deployment url> --environment production --scope goodbyte --token proxyinjected`, and the latest `main` deployment with `--environment staging` for staging. Previews pick the new key up on their next build.
4. Check that `/api/v1/health` and `/api/v1/health/db` return 200 on each redeployed environment and that `get_runtime_errors` shows no new 5xx, then ask the owner to sign in once on production.
5. Record the date, the environments, and the reason here and on the issue that reported the leak. Never record a key.

**What keeps working:** sign-in and sessions. A returning member is found by provider and provider account, not by email, and the stored hash is never rewritten at sign-in. Sessions are signed with `BETTER_AUTH_SECRET`, a different secret, so nobody is signed out.

**The known gap:** stored hashes stay under the old key. The readable email is never stored, so they can't be recomputed. After a rotation, the same-email check no longer covers accounts created before it: a second provider with the same email creates a separate, empty user (no team, needs an invite) instead of being refused. Accounts are never linked, so nobody gains access to anything; the cost is a possible duplicate identity. A rotation also doesn't protect a copy of the `user` table already taken along with the old key, only later ones.

**Not built:** re-hashing a member's email with the current key at their next sign-in (#514 option 2B) would close the gap over time. It can be added later without losing anything, because the old hashes stay valid as stored values. If it is built, these steps gain "end all sessions".

## Database wiring

| Item              | Value                                                                                                                                                                                                                                           |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Store             | Neon `neon-erin-island` (`store_BHYY2Ef0XyishDMe`), Vercel Marketplace, **Launch plan** (`launch_v3`, paid, usage-billed; was Free until Dec 2026, #324), region `pdx1`. Installed and connected by the owner (#63)                             |
| Connected project | `magictracking` only. Environment: **Production only** (Preview removed 2026-12-05, owner-approved on #44)                                                                                                                                      |
| Production        | The Neon project's default branch, through the integration's Production variables                                                                                                                                                               |
| Preview           | Not covered by the integration any more. Ops set `DATABASE_URL` (pooled) and `DATABASE_URL_UNPOOLED` (unused, #402) scoped to Preview, pointing at `dev`, piped from `neon connection-string` and never shown (#44). All previews share `dev`   |
| Staging           | Not covered by the integration (custom environments aren't). Ops set `DATABASE_URL` (pooled) and `DATABASE_URL_UNPOOLED` (unused, #402) scoped to `staging` only, pointing at `dev`, piped from `neon connection-string` and never shown (#147) |
| Development       | Not connected. Local Postgres per #4, never a cloud branch with real data                                                                                                                                                                       |

Variables injected by the integration (names only; all `sensitive`, scoped Production only): `DATABASE_URL` (pooled, for the app), `DATABASE_URL_UNPOOLED` (direct, unused), `NEON_PROJECT_ID`, `PGHOST`, `PGHOST_UNPOOLED`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`, `POSTGRES_URL`, `POSTGRES_URL_NON_POOLING`, `POSTGRES_URL_NO_SSL`, `POSTGRES_PRISMA_URL`, `POSTGRES_HOST`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DATABASE`, `NEON_AUTH_BASE_URL`, `NEON_AUTH_JWKS_URL`, `VITE_NEON_AUTH_URL`, `NEON_DATA_API_URL` (added 2026-12-08). The app reads only `DATABASE_URL` (`server/db/client.ts`), and so do the seed and the operator CLIs. Migrations don't use the Vercel variables: the `Migrate database` workflow (`.github/workflows/migrate.yml`) and the `Neon integration tests` workflow (`.github/workflows/neon-integration.yml`) each build a direct URL with `neon connection-string` and pass it to drizzle-kit as `DATABASE_URL`. Nothing reads `DATABASE_URL_UNPOOLED` (#402).

- **`VITE_NEON_AUTH_URL` stays, unused.** The integration creates it, and rewrites all its variables on every sync, so deleting it would only last until the next one. It is the public URL of Neon Auth, which the app doesn't use. Vite puts a `VITE_*` value into the browser bundle only when code reads `import.meta.env.VITE_…`; nothing does (no `VITE_` in `src/`, `server/`, `shared/` or `vite.config.ts`), and the production bundle contains no Neon URL (checked 2026-12-08). The app must never read it, and no secret may use the prefix.
- **Integration rewrites (2026-12-08, 00:55, 01:06 and 06:02:56 UTC).** Vercel's activity log shows "System rotated Environment Variable … (via Neon)" for every integration variable at once, with no user action before it. Neon's operations log for the project shows no `reset_role_password` at those times, only compute starts and suspends, so the credentials didn't change: the integration rewrote the same values. Production still reached `main` afterwards (`/api/v1/health/db` → 503 with `dbCode` `42P01`, because `main` has no tables yet, while `dev` has them), and staging and previews still reached `dev` (200).
- **TLS.** All three `DATABASE_URL`s (Production, staging, Preview) use `sslmode=require`: every one of them logs `pg`'s "SSL modes 'prefer', 'require', and 'verify-ca' are treated as aliases for 'verify-full'" warning, which only appears for those modes. Today that means the certificate and host name are verified. `pg` v9 / `pg-connection-string` v3 will give `require` libpq's meaning (encrypted, not verified), so the client must ask for `verify-full` before that upgrade. The Production URL belongs to the integration, which would overwrite an edit, so the fix goes in the app's database client (backend ticket, #107 `db-client-tls`).

**If the production password really changes** (Neon's operations log shows `reset_role_password`, or someone resets it in Neon): deployments keep the variable values they were built with, so the running production deployment keeps the old password and every database request fails. You see it as `/api/v1/health/db` → 503 and log lines with `dbCode` `28P01`.

1. Check the operations log: `curl -s -H "Authorization: Bearer proxy-injected" "https://console.neon.tech/api/v2/projects/<neon project>/operations?limit=50" | jq -r '.operations[] | [.created_at, .action, .branch_id] | @tsv'`.
2. Check the variables were rewritten after the reset (names and `updatedAt` only: `GET /v10/projects/<project>/env`, never with `decrypt`).
3. Redeploy the current production deployment so it picks up the new values: `bunx vercel@68.2.0 redeploy <current production url> --scope goodbyte --token proxyinjected`. Before go-live Ops may do this. After go-live it counts as undoing a broken deploy (see Rollback): do it, then tell the owner on the `board` issue straight away.
4. Check `/api/v1/health/db` returns 200 on the production domain.

Staging and previews use variables Ops set from `dev`, which the integration doesn't touch; after a `dev` password reset, re-pipe them (`neon connection-string`) and redeploy staging and open previews.

**Compute scale-to-zero (#414).** Production's Neon compute never suspends: `suspend_timeout_seconds` is `-1`, autoscaling 0.25–8 CU. The owner switched scale-to-zero off in the Neon console on 2026-12-14 at 07:34 UTC, after a cold start made the first save after an idle spell fail with a 500 (#412), and confirmed it as the standing setting on [#412](https://github.com/HoloPollock/MagicTracking/issues/412#issuecomment-7694926451). Cost: the compute stays at 0.25 CU or more all month, about 180 CU-hours, roughly $15–20/month on the Launch plan. Preview, staging and dev computes keep Neon's default scale-to-zero (`suspend_timeout_seconds` `0`, the 5-minute default), so their first request after a quiet spell can take a few seconds; the 10 s pool connect timeout from #413 absorbs that. Check the setting with `curl -s -H "Authorization: Bearer proxy-injected" https://console.neon.tech/api/v2/projects/<neon project>/endpoints | jq -r '.endpoints[] | [.id, .branch_id, .suspend_timeout_seconds, .autoscaling_limit_min_cu, .autoscaling_limit_max_cu] | @tsv'`. Turning scale-to-zero back on in production changes cost and cold starts, so it needs the owner.

**Preview data isolation (done, #44).** Previews and staging read only the synthetic `dev` branch; nothing outside Production gets production's variables. Checked 2026-12-05 by listing variable scopes (names only) and by `/api/v1/health/db` returning 200 with the latest migration on a redeployed preview and on staging. A preview of a PR that adds a migration doesn't see it until the migration merges and the workflow below migrates `dev`.

**Synthetic seed data (#103).** Every **Migrate database** run against `dev` ends with **Seed synthetic data (dev only)**, which applies the #102 seed (team "Test Team (seed)"). The run summary lists its row counts. The seed uses fixed IDs and `ON CONFLICT DO NOTHING`, so re-running it changes nothing; it skips seed rows that already exist rather than repairing them. Runs against `main` skip this step, and the seed itself refuses without `SEED_TARGET=dev` or when the host doesn't match. First seeded 2026-12-08 ([run 47996279719](https://github.com/HoloPollock/MagicTracking/actions/runs/47996279719)); a second run left the data as it was ([run 47996395266](https://github.com/HoloPollock/MagicTracking/actions/runs/47996395266)).

**Re-seed or reset preview/staging data:** never reset `dev` from its parent (`main` is production). To re-seed, run **Migrate database** by hand (Actions → Run workflow → target `dev`), but not while a release is held ([why](#releasing-a-change-with-a-migration)). Merging a PR doesn't start a run unless it changes `db/migrations/**`. Previews and staging read `dev` directly (they don't branch from it), so they see the seed straight away with no redeploy. If seed rows were edited or deleted on `dev`, the seed won't repair them: delete the seed team's rows first, then re-run. After changing a Preview or staging variable, redeploy (`redeploy <url>`, plus `--target staging` for staging) because deployments keep the values they were built with.

**Branch limit and pruning.** The Launch plan allows **5000 branches** (Neon API `owner.branches_limit`, read 2026-12-07); the Free plan's limit of 10 caused #96. Since #44 the integration no longer creates `preview/*` branches, but the ones it made before are not deleted when their PR merges or Git branch is deleted. Hitting a limit makes new previews fail before building with `BUILD_FAILED`, "Resource provisioning failed" (#96). Each stray branch is still billed storage, so every Ops shift runs `scripts/ops/prune-preview-branches.sh` (a dry run), then `--apply`. It deletes only `preview/*` branches whose Git branch no longer exists, and never touches `main`. A failed preview can then be redeployed.

## Backups and restore

Neon has no separate backup job: every branch keeps a **history window**, and a restore is a new branch created from a point in time inside it.

| Item           | Value                                                                                                                                                                                                                                                                                         |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plan           | Neon **Launch** (`launch_v3`, through the Vercel Marketplace store); storage, compute, and history are billed by usage                                                                                                                                                                        |
| Restore window | **7 days** (`history_retention_seconds` 604800, set 2026-12-08 after the owner's approval on #233, option A). Older points fail: "timestamp is before retention window"                                                                                                                       |
| Changing it    | Launch allows up to 7 days (Neon's plan docs; the API doesn't report the maximum). Extra history is billed, so any change needs the owner (ops.md). Set it with a `PATCH /api/v2/projects/<neon project>` of `{"project":{"history_retention_seconds":<s>}}`, then re-run the rehearsal below |

**Restore to a throwaway branch** (rehearsal, or to look at data from before an accident):

1. Find the source branch's ID: `neon branches list --project-id <neon project> --api-key proxy-injected`.
2. Create the branch through the Neon API with both `parent_id` and `parent_timestamp` (UTC, inside the window):
   `curl -sS -X POST https://console.neon.tech/api/v2/projects/<neon project>/branches -H 'Authorization: Bearer proxy-injected' -H 'Content-Type: application/json' -d '{"branch":{"parent_id":"<branch id>","parent_timestamp":"<UTC time>","name":"rehearsal/restore-<n>"}}'`.
   Don't use the CLI's `--parent <timestamp>`: it always branches from the **default (production)** branch.
3. Check it: `neon diff <source branch> --branch rehearsal/restore-<n> --project-id <neon project> --api-key proxy-injected` compares the schemas. Row-level checks need a Postgres connection, which agent sandboxes don't have (the database hosts don't resolve).
4. Delete it: `neon branches delete rehearsal/restore-<n> …`. It is billed storage while it exists.

**Rehearsed** 2026-12-05 (#233) on the synthetic `dev` branch: a branch at 19:55 UTC (2 h back) was created (resolved to LSN `0/1C2C850`), `neon diff` against `dev` showed no schema differences, and it was deleted. A point 8 h back was refused with the retention error. Not yet proven: that restored **rows** match the past state, because `dev` holds no data until the migration workflow runs (#101). Next rehearsal after that: branch `dev` from before its first migration and expect `neon diff` to show the tables missing.

**Rehearsed again** 2026-12-08 (#233) after the window was raised to 7 days: on `dev`, branches at 8 h back (LSN `0/1F56568`, older than the old 6-hour window) and 5 h back (LSN `0/1F76F58`) were both created, `neon diff` against `dev` showed no schema differences, and both were deleted. Points older than 6 hours now restore.

### Restoring production

Replacing production's data with a past point needs a verified owner approval (ops.md). **The owner does every step below**, in the Neon and Vercel dashboards, because agent sessions can't reach the database; Ops prepares the restore point with them and does the steps marked Ops. A rollback of the app never restores the database (see Rollback).

A restore also undoes everything people did for their safety since that point: erased people come back, removed members regain access, and revoked links and ended sessions work again. So the app stays **paused** until that is corrected. Never paste a name, an ID, or a query result from these steps into GitHub.

**Why pause, then restore `main` from its own history** (rehearsed on Neon, 2027-01-02, #884, on a root branch like `main` with a child like `dev`):

| Way                                                            | What happened                                                                                                                                                                                                     | Use it? |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| Restore the branch from its own history                        | It stayed a root branch with the same ID and compute, so the connection string doesn't change. Its child stayed with it. Neon kept the replaced data as a separate branch, which could be deleted at once         | **Yes** |
| Correct a second branch first, then restore the branch from it | The restored branch became a child of the corrected one, and that one a child of the old copy. Neon then refused to delete either ("cannot delete branch that has children"), so the old data would stay for good | No      |

**Before**

1. **Pause the app:** Vercel → `magictracking` → Settings → General → **Pause Project**. `https://mtgmatchtracking.net/api/v1/health` must answer 503 before you go on. Nobody can now change data, or reach the data before it is corrected. Merge nothing until step 12: Vercel doesn't build what is pushed while paused.
2. **Write down the restore point** in UTC, inside the 7-day window, for example `2027-01-02T09:30:00Z`. To look at the data first, use a throwaway branch of `main` (above), and delete it before step 5.
3. **List what changed after it.** In Neon → SQL Editor, branch `main`, run this with the restore point filled in, in all three places. Read it through: it shows every removal, departure, role change, rename, new member, and erasure (`Former member`) since then, and the flags that changed.

   ```sql
   select t.name as team, m.display_name as what, m.role || ', ' || m.status as now_is,
          m.created_at > '<restore point>' as joined_after, m.updated_at, m.id
   from membership m join team t on t.id = m.team_id
   where m.updated_at > '<restore point>'
   union all
   select 'flag', key || ' (' || scope || ')', case when enabled then 'on' else 'off' end,
          null, updated_at, coalesce(team_id, membership_id)
   from feature_flag where updated_at > '<restore point>'
   order by 5;
   ```

4. **Copy the same list for step 7.** It holds IDs, roles and dates only. Keep the one line of output somewhere private until step 13. If a change on it is part of the accident you are undoing, delete that entry (`{…}`) from the line.

   ```sql
   select coalesce(jsonb_agg(jsonb_build_object('id', id, 'role', role, 'status', status,
            'removed_at', removed_at, 'erased', user_id is null)), '[]') as changes
   from membership where updated_at > '<restore point>';
   ```

   **If `main` can't be read,** build the line by hand from the private erasure note ([Account deletion requests](#account-deletion-requests), step 5): `[{"id":"<membership id>","erased":true}]`, with one `{…}` per person. Removals and role changes are then unknown, so ask each team's admins to check their Members page after step 11.

**Restore and correct**

5. **Restore:** Neon → branch `main` → **Backup & Restore** → **From history**, the restore point, **Next**, **Restore**. Don't use "From another branch" (table above). Neon keeps the replaced data as a new branch named `main_old_<time>`. Set that branch to expire in 6 days straight away, in case step 13 is forgotten.
6. **Bring the schema up to date**, in case a migration ran after the restore point: Actions → **Migrate database** → target `main`, `confirm` typed `migrate production`. With nothing pending it changes nothing.
7. **Correct the data.** In the SQL Editor, branch `main`, paste the line from step 4 over the `[]` between the two `$list$` marks and run the whole block. It ends every session and unfinished sign-in, revokes every invite link, erases again (the same changes as `server/cli/erase-member.ts`), then re-applies removals, departures and role changes. It is one statement, so it either does all of it or nothing.

   ```sql
   do $$
   declare
     changes jsonb := $list$[]$list$;
     erased_users text[];
     stuck text;
   begin
     delete from session;
     delete from verification;
     update invite set revoked_at = now() where revoked_at is null;

     select coalesce(array_agg(m.user_id), '{}') into erased_users
     from membership m join jsonb_to_recordset(changes) as c(id uuid, erased boolean) on c.id = m.id
     where c.erased and m.user_id is not null;
     delete from member_preference where membership_id in
       (select id from membership where user_id = any(erased_users));
     update membership set display_name = 'Former member', status = 'removed',
       removed_at = coalesce(removed_at, now()), updated_at = now()
     where user_id = any(erased_users);
     delete from "user" u where u.id = any(erased_users)
       or not exists (select from membership m where m.user_id = u.id);

     update membership m set role = c.role, status = c.status, removed_at = c.removed_at, updated_at = now()
     from jsonb_to_recordset(changes) as c(id uuid, role text, status text, removed_at timestamptz)
     where m.id = c.id and c.role is not null;

     update team t set emptied_at =
       (select coalesce(max(m.removed_at), now()) from membership m where m.team_id = t.id)
     where t.emptied_at is null
       and not exists (select from membership m where m.team_id = t.id and m.status = 'active');

     select string_agg(t.id::text, ', ') into stuck from team t
     where exists (select from membership m where m.team_id = t.id and m.status = 'active')
       and not exists (select from membership m
                       where m.team_id = t.id and m.status = 'active' and m.role = 'admin');
     if stuck is not null then
       raise exception 'Nothing was changed. These teams would have no admin: %', stuck;
     end if;
   end $$;
   ```

   - **"These teams would have no admin":** the team's admin joined after the restore point, so they aren't in the restored data. Choose a member who is, set `"role":"admin"` in their entry (or add `{"id":"<membership id>","role":"admin","status":"active"}`), and run the block again.
   - It also deletes sign-ins that belong to no team, because someone who joined and was erased after the restore point is otherwise missed. Anyone else affected just signs in again.

8. **Check while still paused.** Paste the same line over the `[]` again. Every number must be 0.

   ```sql
   with c as (
     select * from jsonb_to_recordset($list$[]$list$::jsonb)
       as x(id uuid, role text, status text, erased boolean)
   )
   select
     (select count(*) from session) as sessions,
     (select count(*) from invite where revoked_at is null) as active_links,
     (select count(*) from c join membership m using (id)
      where c.erased and (m.user_id is not null or m.display_name <> 'Former member'
        or m.status <> 'removed')) as not_erased,
     (select count(*) from c join membership m using (id)
      where (m.role, m.status) is distinct from (coalesce(c.role, m.role), coalesce(c.status, m.status))
     ) as wrong_role_or_status;
   ```

9. **Flags:** for each flag step 3 listed, set it again with [Set feature flag](#turn-a-flag-on-or-off), or a feature that was switched off comes back on.

**After**

10. **Resume:** Vercel → Settings → General → **Resume Project**. It serves again within a few minutes, with no redeploy. If step 8 or 9 isn't clean, don't resume.
11. **Ops checks:** `/api/v1/health/db` answers 200 and its `migration.id` equals `sha256sum db/migrations/<newest>.sql` on `main`, and `get_runtime_errors` shows nothing new.
12. **Deploy anything merged during the pause:** if the newest `main` commit has no production deployment, redeploy it from Vercel.
13. **Delete the old copy**, `main_old_<time>`, as soon as nothing more is needed from it, and **at most 7 days after the restore**: Neon → Branches → its menu → **Delete**. Someone erased after the restore is still in it, and the privacy page says restore copies are gone within 7 days. If Neon says it has children, they were branched from `main` after the restore point: delete those first. Then delete the line from step 4. Ops confirms with `neon branches list` that no `main_old_*` branch is left.
14. **Tell the teams:** everyone signs in again and needs new invite links, people who joined after the restore point need a new invite, and matches, decks and name changes made after it are gone.

**What this can't undo:** between steps 5 and 7, people erased again were back in `main`, so its history holds them for 7 days **from step 7**, not from their first erasure. For those people the privacy page's "gone within 7 days" is late by the days between the two. Only a shorter restore window would avoid that, and that is an owner decision.

**Rehearsed** 2027-01-02 (#884). The SQL above was taken from this file and run on a local Postgres with the real migrations and synthetic data, and the Neon steps on throwaway schema-only branches (results in the PR). **Not rehearsed:** the clicks in the Neon and Vercel dashboards (agents have no browser login there; the Neon labels come from its docs), pausing production, and running the SQL on Neon itself (its database hosts don't resolve from agent sessions). Re-run the SQL rehearsal after any change to `server/cli/erase-member.ts` or the membership, invite, or session tables.

## Security headers

`vercel.json` adds these to every response (pages, assets, and `/api/**`), for go-live checklist #233:

| Header                    | Value and reason                                                                                                                                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Content-Security-Policy` | `default-src 'self'`, with `script-src`, `style-src`, `img-src` (`data:` too), `font-src`, `connect-src` all `'self'`; `object-src 'none'`; `base-uri`, `form-action` `'self'`; `frame-ancestors 'none'`. No `'unsafe-*'` |
| `X-Frame-Options`         | `DENY`, for browsers that ignore `frame-ancestors`                                                                                                                                                                        |
| `X-Content-Type-Options`  | `nosniff`                                                                                                                                                                                                                 |
| `Referrer-Policy`         | `no-referrer`, so an invite URL never leaks in a `Referer` (FRONTEND_ARCHITECTURE §7)                                                                                                                                     |
| `Permissions-Policy`      | `camera=(), microphone=(), geolocation=()`                                                                                                                                                                                |

Vercel adds `Strict-Transport-Security` itself: `max-age=63072000` on the production domain `mtgmatchtracking.net` (checked 2026-12-08), and `max-age=63072000; includeSubDomains; preload` on `*.vercel.app`. `/api/**` (including `/api/auth/**`) also sends `cache-control: private, no-store` from the Nitro route rule in `vite.config.ts`.

- **The CSP has no `'unsafe-inline'`.** The built `index.html` has no inline script or style, and Vue's `:style` bindings set properties through the DOM, which CSP allows. A change that adds an inline `<script>`, a `<style>` block in `index.html`, a third-party script, font, or image host, or a fetch to another origin must update the CSP in the same PR.
- **OAuth sign-in** is a top-level navigation to Google or Discord, which CSP doesn't restrict.
- **The Vercel Toolbar** (comments on previews) loads from `vercel.live`, which the CSP blocks. That's accepted: agents don't use it, and production has no toolbar.
- **Check on a deployment:** fetch `/` and `/api/v1/health` with the connector's `web_fetch_vercel_url` and read the headers.

## Rate limits

Vercel Firewall custom rules (project → **Firewall**), published 2026-12-06 (#233 step 2). Each counts requests **per client IP** in a fixed 60-second window and answers `429` over the limit:

| Rule                 | Matches                                                | Limit      |
| -------------------- | ------------------------------------------------------ | ---------- |
| `RL auth`            | `POST` on paths starting `/api/auth/`                  | 20 / 60 s  |
| `RL invite and join` | `POST /api/v1/invites/preview`, `POST /api/v1/join`    | 20 / 60 s  |
| `RL writes`          | `POST`, `PATCH`, `DELETE` on paths starting `/api/v1/` | 300 / 60 s |

- **Where they apply:** every environment. Each rule matches only path and method (live config version 10, 2026-12-12). At go-live Ops removed the earlier `environment` **≠ `production`** condition, which had kept production out until then (#233, #305). Change the rules with `PATCH https://api.vercel.com/v1/security/firewall/config?projectId=…&teamId=…` through the proxy-injected token: the Vercel connector can read the firewall config but gets `403` on writes.
- **Vercel Authentication answers first (proven 2026-12-07, #305).** Requests that deployment protection answers never reach the custom rules. The owner's 22-`POST` burst from one IP got 22 × `302` (the login redirect) with no `waf_rule_id`. A temporary log-only rule on the probe path then logged only the request that had passed protection (a `404` from the app), not the share-link `307` before it. So on staging and previews the rate limits only count requests that are already past Vercel Authentication, and an anonymous burst there can never get a `429`.
- **Proving a `429`:** only on production, which has no Vercel Authentication. Agent sessions send a burst from many IPs (25 requests left from 12 addresses on 2026-12-12), so no single IP reaches 20. Two ways: a burst from **one** machine, such as the owner's (`for i in $(seq 22); do curl -s -o /dev/null -w '%{http_code} ' -X POST https://mtgmatchtracking.net/api/auth/ops-rate-limit-probe; done; echo`: twenty `404`s, then `429`), or, from an agent session, lower `RL auth` to 2 for a few seconds, burst, and restore it straight away. Proven the second way at go-live: 40 requests, with `429`s once an IP passed 2, then the limit was set back to 20 ([#233](https://github.com/HoloPollock/MagicTracking/issues/233#issuecomment-7651160963)).
- **How long Vercel keeps firewall data** (read 2026-12-19, #517): **30 days today.** This is the traffic and rule-hit data behind the project's **Firewall** tab, not the 60-second counting window above: for each request, the action taken, the rule that matched, and the client IP, user agent, path, network (ASN), TLS fingerprint, and country ([Vercel: Firewall Observability, Traffic](https://vercel.com/docs/vercel-firewall/firewall-observability#traffic)). Vercel's page says every team plan keeps the last 24 hours and "Observability Plus extends that retention to 30 days" ([Vercel: `vercel firewall`, Traffic](https://vercel.com/docs/cli/firewall#traffic), page dated 2026-12-10). Observability Plus is on for the Goodbyte team (see [Observability](#observability) → Retention), so the 30-day figure applies. Observed the same day: `bunx vercel@68.2.0 firewall traffic list --since 17d --dimension rule --scope goodbyte --token proxyinjected`, a window Vercel's page says needs Observability Plus, returned daily totals back to 2026-12-02, the day the project was created, including the 19 `RL auth` rate-limited requests of 2026-12-12. The 30-day limit itself has not been reached or observed yet. This follows the same team setting as the request logs. The owner decided on 2026-12-19 to keep Observability Plus on (#512, option B), so 30 days stays; turning it off would move this figure to 24 hours too. Vercel documents no separate retention for how long the per-IP counters themselves live beyond the 60-second window.
- **Read what the rules did:** connector `create_observability_query` with metric `vercel.request.count`, filter `waf_action ne 'allow'`, grouped by `environment`, `waf_rule_id`, and `http_status`. Group by `client_ip` to see how many addresses a burst came from.
  This metric doesn't include requests that Vercel's own protection challenged (next section).

### Challenges from Vercel's automatic protection

Vercel's automatic DDoS protection (`sys_dos_mitigation`) is always on and is not one of our rules. It can answer any request, scripts included, with a `403` and `x-vercel-mitigated: challenge`. A page whose script is challenged can stay blank (#850).

- **Where challenges are visible:**
  - Connector: `query_observability_metrics`, metric `vercel.firewall_action.count`, grouped by `wafAction` and `wafRuleId`. Add `asnName`, `clientUserAgent` or `requestPath` to see what was hit, and a `unique` aggregation on `clientIp` to count addresses without listing them. Grouping by `wafSource` failed with a `402` (needs a paid Priority project). Write filters as `wafAction:"challenge"`: on 2026-12-28 `wafAction = 'challenge'` gave no error and counted 0 where there were 341.
  - CLI: `bunx vercel@68.2.0 firewall traffic list --since <time> --until <time> --dimension rule --json --project magictracking --scope goodbyte --token proxyinjected`.
  - Dashboard: project → **Firewall**.
- **Where they are not visible:** `vercel.request.count` showed only allowed requests for 2026-12-27 15:54–16:10 UTC, while the metric above showed 226 challenges and 35 failed ones. `firewall alerts list` and the attack status were empty too. So "0 errors" in a health check doesn't rule challenges out.
- **What sets it off:** Vercel's data names the rule, not the reason. Each challenged run so far had one of the shared Google Cloud addresses that agent sessions send from challenged, starting early in the run. Request volume alone doesn't explain it: from 2026-12-20 to 2026-12-26 the same test browser made about 102,000 requests with no challenge.
- **How long it lasts:** it varies, and it can go on for as long as tests keep running. Two runs on 2026-12-27 saw about 4 minutes; a third saw challenges in every minute from 21:56 to 22:12 UTC (#861).

#### Running e2e tests on production

CI already runs the full suite on every PR, so production normally needs only the small set.

| Use                | When                                                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| **Small set**      | Routine production checks. It can be challenged too (see below).                                                                |
| **The full suite** | The small set failed for a reason other than a challenge, or someone needs full coverage of a deployment. It may be challenged. |

**Small set:** the sign-in page, a deep link with a reload, the API's JSON 404, one logger save and one results page, at both sizes. Saves and results are stubbed in the browser, so it writes nothing to production.

```bash
PW_BASE_URL=https://mtgmatchtracking.net bunx playwright test --trace off \
  --project=mobile --project=desktop --workers=1 --output=test-results/prod-smoke \
  sign-in deep-link acceptance-logger-save acceptance-results \
  -g 'leads with the wordmark|loads directly and survives a reload|returns a JSON 404|a save clears the match|win % excludes draws'
```

It must say `10 passed`. A lower total means a test was renamed: fix the titles after `-g`. Check the signed-out API with `curl -s -o /dev/null -w '%{http_code}\n' https://mtgmatchtracking.net/api/v1/teams`, which must print `401`.

**Full suite:**

```bash
for i in 1 2; do
  PW_BASE_URL=https://mtgmatchtracking.net bunx playwright test --trace off \
    --project=mobile --project=desktop --workers=1 --shard=$i/2 --output=test-results/prod-$i &
done
wait
```

**If tests fail,** query the metric above for the run's time window before filing a bug. **A failure with no challenge in its time window is a real failure.** If there were challenges:

1. Let the run finish.
2. Stop all test traffic to production for about 2 minutes.
3. Rerun only the failures: the same command with `--last-failed` added (for the full suite, in place of `--shard=$i/2`). Keep each `--output`, because the list of failures is stored there. `No tests found` means that shard had nothing to rerun.
4. If tests still fail, check the metric for the rerun's window too. No challenge there means a real failure. If it was challenged again, repeat steps 2 and 3 once.
5. **Stop after two reruns.** If the second one was challenged too and tests still fail, send no more test traffic to production that shift, and leave the small set to the next shift.
6. Report what is left. List each check that hasn't passed in any of the runs, with its size (mobile or desktop), as **unconfirmed**, and give the challenge counts. A challenged run is neither a pass nor an app failure: don't write that production passed, and don't file a bug from it.

**Why two:** in the small-set runs below, the challenges cleared by the first rerun (2026-12-30) or the second (2026-12-28), or not at all (2026-12-29). On that day a third rerun, after the longest pause, passed 0 of 3, and more test traffic may keep the challenges going. The full suite did need three on 2026-12-27, but only the last of those followed a recorded pause.

**What we know, and what we have seen only once:**

- **One worker per shard doesn't prevent challenges.** The full-suite command above ran clean once (2026-12-27 18:22–18:26 UTC: 452 passed, 2 skipped), but a one-worker run at 16:04 that day was challenged. The same evening, 21:56–22:16 UTC, it was challenged 290 times, with 95 failed challenges:

  | Pass                                            | Tests | Passed | Failed | Skipped |
  | ----------------------------------------------- | ----- | ------ | ------ | ------- |
  | Full suite                                      | 488   | 343    | 143    | 2       |
  | `--last-failed`                                 | 143   | 112    | 31     | 0       |
  | `--last-failed`, shard 2 only                   | 12    | 3      | 9      | 0       |
  | `--last-failed`, after about 90 s of no traffic | 28    | 28     | 0      | 0       |

- **The failures were the challenges, not the app:** every failed test passed on a rerun, in that run and in an earlier one that day (109 failures).
- **A pause doesn't always clear it.** About 90 s was enough once (last row), and about 2 minutes was enough on 2026-12-30. On 2026-12-28 the first pause of about 2 minutes was not, and the second was. On 2026-12-29 pauses of about 2 min, 2.5 min and 3 min 45 s all failed to clear it (next table).
- **The small set can be challenged too.** On 2026-12-28 it ran clean at 00:13 UTC (10 passed, 146 requests, 0 challenges), then was challenged that afternoon and on the next two days (the Auditor's runs, from [#867](https://github.com/HoloPollock/MagicTracking/issues/867) and, for 2026-12-30, its handoff on [#58](https://github.com/HoloPollock/MagicTracking/issues/58)):

  | Run (UTC)                                | Pause before  | Passed  | Challenges | Failed challenges |
  | ---------------------------------------- | ------------- | ------- | ---------- | ----------------- |
  | 12-28 15:55:31–15:56:19                  | none          | 0 of 10 | 11         | 5                 |
  | 12-28 15:58:20–15:59:09, `--last-failed` | about 2 min   | 1 of 10 | 13         | 1                 |
  | 12-28 16:01:09–16:01:17, `--last-failed` | about 2 min   | 9 of 9  | 0          | 0                 |
  | 12-29 21:55:50–21:56:21                  | none          | 6 of 10 | about 9    | 1                 |
  | 12-29 21:58:35–21:58:59, `--last-failed` | about 2 min   | 0 of 4  | 8          | 3                 |
  | 12-29 22:01:25–22:01:45, `--last-failed` | about 2.5 min | 1 of 4  | 9          | 0                 |
  | 12-29 22:05:30–22:05:49, `--last-failed` | 3 min 45 s    | 0 of 3  | 5          | 2                 |
  | 12-30 09:55                              | none          | 2 of 10 | 15         | not recorded      |
  | 12-30 09:58, `--last-failed`             | about 2 min   | 8 of 8  | 0          | 0                 |

Don't add a firewall rule or bypass, or pause the protection, to get a run through: that needs a verified owner reply.

## Observability

Every `/api/**` response carries an `x-request-id` header, and an error body repeats it as `error.requestId`. The app writes **one JSON line** to the runtime logs for each API request that returns a 5xx (`console.error`, `"msg":"api request failed"`) or takes at least 1000 ms (`console.warn`, `"msg":"api request slow"`), with `requestId`, `method`, `path`, `status`, and `durationMs`, plus `errorName`, `errorCode`, and the Postgres `dbCode` (SQLSTATE) on failures (#244). It never logs bodies, headers, query strings, or error messages. Fast successful requests write nothing.

- **Find a request by its ID** (a user reports the ID from an error screen): connector `get_runtime_logs` with `projectId` `prj_lXBCGket20WGxJudIJDGGFf0J3Qc`, team `goodbyte`, `query: "<requestId>"`, and a `since` window that covers the time. Or the dashboard: project → **Logs**, search the ID. A new line is searchable about 10 s after the request.
- **Error rate:** connector `get_runtime_errors` (`since: "24h"`) for the grouped 5xx errors by route; `get_runtime_logs` with `level: ["error"]` and `group_by: "requestPath"` for counts per route.
- **Route timings:** `get_runtime_logs` with `query: "api request slow"` lists slow requests with `durationMs`. Full latency per route is on the dashboard: project → **Observability** → Vercel Functions.
- **Retention:** **up to 30 days**, by the owner's decision on 2026-12-19 ([#512](https://github.com/HoloPollock/MagicTracking/issues/512), option B): Observability Plus stays on for its debugging history, and the privacy page says "for up to 30 days" instead of "1 day" (#522, on production since 2026-12-19). 30 days is Vercel's table; 17 days is what has been observed so far (the whole life of the project). The Goodbyte team is on the **Pro** plan **with Observability Plus on**, which keeps runtime logs and request records for 30 days instead of Pro's 1 day ([Vercel: runtime logs, limits](https://vercel.com/docs/logs/runtime#limits); [Observability Plus](https://vercel.com/docs/observability/observability-plus)). Evidence, 2026-12-19: `GET /v2/teams/<team>` shows `enabledInvoiceItems.observabilityBase.enabled: true` with an observability entitlement dated 2025-06-19 (the team had it long before this project existed); the connector's `get_observability_configuration_projects` lists no project as excluded; and both `get_runtime_logs` and `vercel logs requests` still return records from 2026-12-02, the day the project was created, so the 30-day limit itself has not been reached or observed yet. Earlier versions of this line said "without Observability Plus" from the plan name alone, which was wrong, and #108 item 6 promised 1 day on that basis. `scripts/ops/check-log-retention.sh` checks the 30 days daily (see [Daily production check](#daily-production-check)). The check reads days 31 to 32, and the project was created on 2026-12-02, so its first meaningful pass is on 2027-01-03; an earlier one only shows that the project is young. Turning Observability Plus off, excluding the project from it, or changing the promised figure needs the owner again (a cloud setting with a cost side, and a privacy page change in the same release).
- **What Vercel's own request logs hold, which the app can't scrub** (#501, spike #378; checked 2026-12-19):
  - **What:** besides our log lines, Vercel records every request itself: method, host, path, status, region, firewall result, the user agent, and the **search params**, meaning the full URL with its query string ([Vercel: runtime logs, log details](https://vercel.com/docs/logs/runtime#log-details)). The OAuth callback (`/api/auth/callback/<provider>?code=…&state=…`) therefore leaves its `code` and `state` there. Both are single-use and short-lived, and useless once the sign-in completes. No application code runs before Vercel writes this record, so nothing in the repository can remove or shorten it. Our own lines never contain query strings (above).
  - **Checked on the live project:** for a synthetic request with a query string, `vercel logs requests` returned the record, and filtering on `requestSearchParams` answered that the dimension exists but "is not publicly queryable". So Vercel stores the query string, and the CLI and API request queries don't return it. That the dashboard's log detail panel shows it is from Vercel's page above, not seen by us: agent sessions can't open the dashboard.
  - **How long:** the same as runtime logs, see **Retention** above: up to 30 days, because Observability Plus is on (#512). Request records from 2026-12-02 were still returned on 2026-12-19. Web Analytics is off, Speed Insights was never enabled, and there are no log drains (`scripts/ops/check-vercel-tracking.sh` printed `OK` on 2026-12-19); that script does not look at Observability Plus or at how old the stored records are; `check-log-retention.sh` does the second.
  - **Who can read them:** members of the Goodbyte Vercel team whose role includes "viewing observability and log data" ([Vercel: access roles](https://vercel.com/docs/rbac/access-roles)), which today is two members (one Owner, one Developer), plus anything holding a token of theirs: the Ops credential and the read-only Vercel connector the other agents use (README §9). Vercel itself processes the data as our host. Nobody else: the logs are not public, and no drain sends them anywhere.
  - **What else would lengthen this:** any log drain (the drain's own retention, outside Vercel). It needs an owner decision and a privacy page update first (#232 item 4A); `check-vercel-tracking.sh` fails the daily check if a drain appears.
- **Nothing else collects request data.** No log drains on the team or the project, and Speed Insights is not enabled (checked through the Vercel API on 2026-12-06, #265, and again on 2026-12-09; checked daily since 2026-12-17 by `scripts/ops/check-vercel-tracking.sh`, see [Daily production check](#daily-production-check)).
- **Web Analytics is off.** It was switched on for `magictracking` on 2026-12-08 17:52 UTC and never collected anything, because the app loads no `/_vercel/insights` script. At the owner's request ([#91](https://github.com/HoloPollock/MagicTracking/issues/91)), Ops turned it off on 2026-12-09 with `bunx vercel@68.2.0 project web-analytics disable magictracking --yes --scope goodbyte --token proxyinjected` (project `webAnalytics.disabledAt` is now set). Check it with `GET /v9/projects/<project>` → `webAnalytics.disabledAt`. CSP `script-src 'self'` and `connect-src 'self'` are unchanged.
- Adding the Web Analytics script, Speed Insights, a log drain, or an error tracker needs an owner decision (#232 item 4A) and a privacy page update in the same release.
- Verified on production (`main` f4574db) on 2026-12-05 (#233): `GET /api/v1/health/db` returned 503 with `x-request-id: DUpnN8vnlF8F0gCwY0ygrQ`, and a `query` for that ID found the line `{"msg":"api request failed",…,"status":503,"durationMs":593,"errorName":"AppError","errorCode":"unavailable","dbCode":"42P01"}` (no migrations yet, #101).

## Scheduled jobs

One schedule, declared in `vercel.json` under `schedules` (Vercel Schedules, a `path` target because the route already checks a secret):

| Name            | When             | Calls                                                                                                                                              |
| --------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `purge-expired` | Daily, 10:17 UTC | `GET /api/v1/cron/purge-expired` (#263, #461): deletes expired retry records, sessions, sign-ins, and invites, then teams emptied over 30 days ago |

- **Secret:** the route needs `Authorization: Bearer <CRON_SECRET>`, which Vercel's scheduler sends. `CRON_SECRET` is a **sensitive** variable with its own random value in Production, `staging`, and Preview (created 2026-12-06, #266). Without it the route answers 503; with a wrong or missing header, 401. Its response holds counts only.
- **CLI:** `vercel schedules` has no `--project` flag. Run it from a folder holding `.vercel/project.json` with the project and team IDs (a scratch folder is fine; don't commit `.vercel/`).
- **Where it runs:** Vercel keeps separate schedule state per environment. A new static schedule starts active in Production and inactive in `staging` and Preview.
  - `staging`: enabled once with `bunx vercel@68.2.0 schedules enable purge-expired --environment staging --scope goodbyte --token proxyinjected`; the state persists across deployments.
  - Production: **active since 2026-12-14 11:53 UTC** (owner-approved on [#406](https://github.com/HoloPollock/MagicTracking/issues/406#issuecomment-7697811515)). It was kept off before go-live because the production database had no tables, and the go-live release step (#233) missed enabling it. Enabled with the same command and `--environment production`, then invoked once with `schedules invoke purge-expired --environment production`: execution `succeeded`, and the `purge expired` log line showed 0 rows due in every table.
  - Preview: off. To test a branch, enable it there for a short time (`--git-branch <branch> --for 1h`) or invoke it.
- **Run by hand:** `bunx vercel@68.2.0 schedules invoke purge-expired --environment <production|staging> --scope goodbyte --token proxyinjected`. Check runs with `schedules executions list purge-expired --since 7d` (same flags) or project → **Schedules** in the dashboard; the runtime log shows `GET /api/v1/cron/purge-expired` with status 200. Each successful run also logs one info line (#297): search runtime logs for `purge expired` to see what a run deleted. No such line after a run means it failed; look for an error line on the same request.
  - **Sample line** (production, 2026-12-19 10:17 UTC; fields as in `server/api/v1/cron/purge-expired.get.ts` and `PurgeCounts` in `server/services/purge.ts`): `{"msg":"purge expired","requestId":"<request id>","idempotencyRecords":0,"sessions":0,"verifications":0,"invites":0,"emptiedTeams":0,"emptiedTeamFailures":0}`. Every field after `requestId` is a count of rows deleted in that run: retry records, sessions, sign-in verifications, invites, and teams emptied over 30 days ago (#461). `emptiedTeamFailures` counts teams whose deletion failed and will be tried again the next day; anything above 0 there needs a look. The line holds counts only: no IDs besides the request ID, no names, no row data.
- **Rotate `CRON_SECRET`:** edit the variable for that environment in the dashboard (Settings → Environment Variables) or remove and re-add it from `openssl rand -base64 32` piped straight in (never displayed), then redeploy that environment (the scheduler reads the new value from the next deployment). Rotating the production value after go-live needs the owner (agents/ops.md).

## Migration release step

Migrations never run from a build or a request handler. They run only in the GitHub Actions workflow **Migrate database** (`.github/workflows/migrate.yml`), one run at a time (`concurrency: db-migrations`), with `bunx drizzle-kit migrate` over the **direct** connection string, resolved from the Neon API in the job and masked.

1. **On every push to `main`:** the `production-status` job asks production's database which migrations it hasn't applied. If there are none, nothing runs.
2. **`dev` first (previews and staging):** if production has something pending, the `migrate` job applies it to `dev`. Its summary lists the applied migrations, migration file hashes, tables, and the seed row counts. Then `/api/v1/health/db` on staging returns 200 with the newest migration id. Ops can also run it by hand: Actions → Migrate database → Run workflow → target `dev`, but not while a release is held (next section).
3. **Production:** the `production-release` job then applies additive migrations to production by itself. It holds anything else for owner approval (below).
4. Comment the result on the PR that added the migration.

First production migration: 2026-12-12 ([run 48971028177](https://github.com/HoloPollock/MagicTracking/actions/runs/48971028177)); production's `/api/v1/health/db` has returned 200 since.

### Releasing a change with a migration

Production must have a migration before it serves the code that needs it. On 2026-12-14 it didn't for about 87 minutes (`0007_match_opponent_member`, [#428](https://github.com/HoloPollock/MagicTracking/issues/428#issuecomment-7711973481), [#442](https://github.com/HoloPollock/MagicTracking/issues/442)). Two parts keep the order now:

- The **`production-release`** job (`migrate.yml`) passes only when production has every migration on that commit.
- A Vercel **Deployment Check** on that job keeps the production domains on the old deployment until it passes (on since 2026-12-24).

**A manual "Migrate database" run can release a held deployment (#885).** It adds a _skipped_ `production-release` to the newest `main` commit as soon as its `migrate` job ends, even if that job failed or the target was `dev`. Vercel matches the check by name only and keeps the newest result: on 2027-01-02 a `dev` run turned the recorded `succeeded` into `skipped` ([run](https://github.com/HoloPollock/MagicTracking/actions/runs/53297250011)). Vercel lists `skipped` as not blocking ([conclusions](https://vercel.com/docs/checks/creating-checks)), so treat it as a pass. Until `migrate.yml` is fixed (owner-only, diff on #885):

- Never run it by hand with target `dev` while `production-release` on the newest `main` commit is red or still running.
- With target `main` (below), watch the run. If it fails, choose **Re-run failed jobs** on the newest `main` commit's run straight away, so the red result is the newest again, and check which commit production serves. If it is the held one, roll back (see Rollback).

**What runs by itself:** new tables, types, and plain indexes, new columns that are nullable or have a default, and foreign keys on new columns (`scripts/ops/pending-migrations.ts`). Everything else is held, for example drops, renames, type changes, `NOT NULL`, data updates, new checks or unique rules on existing tables, anything with `IF NOT EXISTS`, and several actions in one `ALTER TABLE`, because the code that is still live might not cope with it.

**When a release is held** (`production-release` is red on `main`, and the log names the migration): every later merge is held too, so handle it first.

1. Read the migration. Ask the owner for approval (agents/ops.md), saying what could break while the old code is still live.
2. After a verified approval: Actions → Migrate database → Run workflow → target `main`, with `confirm` typed exactly `migrate production`.
3. On the newest `main` commit's run, choose **Re-run failed jobs**. `production-release` asks the database again, passes, and Vercel releases that deployment.
4. Check that production's `/api/v1/health/db` `migration.id` equals `sha256sum db/migrations/<newest>.sql` on `main`.

- **The job failed for another reason** (Neon or GitHub unavailable, or the migration itself failed): Drizzle applies all pending migrations in one transaction, so a failure leaves production as it was. Fix the cause and re-run the failed jobs.
- **"Still not applied":** the migration's journal time is older than one already applied, and Drizzle skips those. The backend lane regenerates it with a new time.
- **Emergency only:** **Force Promote** on the Vercel deployment skips the check. Use it only when the job can't run and nothing is pending on production.

**How to spot a gap after the fact:**

1. Production deployment time for the commit: `list_deployments` with `target: production` (or `bunx vercel@68.2.0 ls magictracking --environment production …`), and the `created` time of the first deployment whose commit includes the migration's PR.
2. Migration run time: `gh api 'repos/HoloPollock/MagicTracking/actions/workflows/migrate.yml/runs?per_page=50' --jq '.workflow_runs[] | [.id, .created_at, .conclusion] | @tsv'`, and the run's `production-release` job (or, for a manual run, its target `main`) is the production one.
3. The gap is the deployment time to the migration run's finish time. If the code needs the new schema, check runtime logs over that window (`get_runtime_logs`, level error) and report the window and its impact on the PR that added the migration.

### Neon integration tests

The local and CI integration tests run on PGlite. **Neon integration tests** (`.github/workflows/neon-integration.yml`, #132) run the same migrations and db/server integration tests against real Neon, behind its pooler, before launch and after changes to migrations or database code.

- **Run it:** Actions → Neon integration tests → Run workflow on `main` (the job refuses other refs). It uses the `preview-dev` environment's `NEON_API_KEY`, never runs on PRs, and shares `concurrency: db-migrations` with Migrate database, so the two never overlap.
- **What it does:** creates a throwaway branch `it/run-<run id>-<attempt>` of synthetic `dev` (expires in 2 h) with an empty `it_test` database, applies migrations over the **direct** connection, runs `vitest --project integration` over the **pooled** connection, and always deletes the branch, even on failure. Connection strings and the password are masked.
- **Read the result** in the run's summary:
  - _Applied migrations:_ `id | hash | created_at` from `drizzle.__drizzle_migrations`.
  - _Journal:_ `tag | when | sha256` for each file. The count and order should match the applied list.
  - _Server:_ the Postgres version.
  - _Integration tests:_ files, passed, failed, skipped. Green means failed 0.
- **After it runs:** `neon branches list` shows no `it/*` branch. If the delete step warned instead, the branch expires within 2 h; delete it by hand if it's still there.
- Last run: 2026-12-08, green, 287 passed ([run 48033426586](https://github.com/HoloPollock/MagicTracking/actions/runs/48033426586)).

## Rollback

- **Preview:** push a fix to the branch (a new preview replaces the old one), or redeploy an earlier preview: `bunx vercel@68.2.0 redeploy <deployment-url> --scope goodbyte --token proxyinjected`. Ops may do this at any time.
- **Production, fast (seconds, no rebuild):**
  1. List candidates: `bunx vercel@68.2.0 ls magictracking --environment production --scope goodbyte --token proxyinjected`.
  2. `bunx vercel@68.2.0 rollback <previous-production-deployment-url> --scope goodbyte --token proxyinjected`, then `bunx vercel@68.2.0 rollback status magictracking --scope goodbyte --token proxyinjected`. On the Hobby plan only the immediately previous production deployment is allowed; Pro can pick any.
  3. Check `/api/v1/health` and `/` on the production domain (connector `web_fetch_vercel_url`), and the 5xx count with `get_runtime_errors`.
  4. **After a rollback, new pushes to `main` no longer reach the production domains** until a deployment is promoted. Once the fix is merged and its `main` build is READY: `bunx vercel@68.2.0 promote <fixed-deployment-url> --scope goodbyte --token proxyinjected`. That restores automatic production deploys.
- **Production, durable (revert the change):** revert the squashed PR on GitHub (the PR page's **Revert** button opens a revert PR). It goes through QA like any PR; merging it deploys `main` again. Use this after a fast rollback, so `main` matches what production serves.
- **Who may roll back production:** before go-live, nobody uses production. After go-live, a production rollback needs a verified owner approval, unless it's undoing a broken deploy, which the owner should then be told about right away.
- **Staging** (rehearsal target): `bunx vercel@68.2.0 redeploy <earlier main deployment url> --environment staging --scope goodbyte --token proxyinjected` rebuilds that commit into staging (about 15 s), and the same command with the latest `main` deployment rolls it forward. Rehearsed on 2026-12-05 (#233): staging went from 7a28b8c to 6b7698b (the served asset hashes changed) and back, `/api/v1/health` returned 200 after.
- A rollback never reverts the database. Migrations are additive and backward compatible (see the migration step), so the previous app version keeps working on the newer schema.

## First admin bootstrap

The first admin is created by an operator, never by the first visitor (BACKEND_ARCHITECTURE §6 "Initial admin"). The command is `bun run admin:bootstrap -- <google|discord> <provider-account-id> "<display name>" "<team name>"` (`server/cli/first-admin.run.ts`). It runs in one transaction and refuses once any membership exists, so a second run changes nothing.

**Staging** (done 2026-12-05, #147: the owner, via Google):

1. The person who becomes admin signs in once on `magictracking-staging.vercel.app` with the chosen provider. They land on the access-required page; that creates their provider account row.
2. GitHub **Actions → Bootstrap first admin (staging) → Run workflow** (`.github/workflows/bootstrap-admin.yml`). Pick the provider, type the display name and team name.
3. The workflow resolves the `dev` branch connection string from the Neon API (masked), checks there is exactly one account for that provider, and runs the command with that account's id. Neither the connection string nor the account id is printed.
4. Sign in again on staging: the admin now reaches the app.
5. **Delete the workflow run** (the run page → **⋯ → Delete workflow run**) when the names typed were a real person's or team's, so its inputs and log don't stay in Actions. The repository is public, so anyone signed in to GitHub can read a run's log.

**The typed names must not reach the log (#508).** GitHub prints a step's `env:` block before the step's script runs, so a name passed as `${{ inputs.display_name }}` is shown in clear text even if that step masks it. Since #535 (2026-12-21) this workflow, **Erase member**, and **Set feature flag** read typed names and ids from the event file and mask them in the job's first step; step 5 stays as a second protection. `bash scripts/ops/check-workflow-inputs.sh` fails while any workflow passes `display_name`, `team_name`, or the erase workflow's `confirm` through a `${{ }}` expression, or declares those inputs without masking them in the first step of the job. Run it after any change under `.github/workflows/`; it prints `OK …` and exits 0 when clean, and CI runs it on every PR (`checks.yml`). Its cases (each a clean workflow plus one leak, with the exit code expected) are in `scripts/ops/check-workflow-inputs.test.sh`; run that after changing the script.

Agents' sandboxes can't reach Neon's database hosts, so this runs in GitHub Actions, like migrations. It shares the `db-migrations` concurrency group, so it never overlaps a migration.

### How long GitHub keeps workflow run logs

**90 days, GitHub's default, unless a run is deleted sooner** (stated 2026-12-19, #517). The repository's own setting could not be read from an agent session: `gh api repos/HoloPollock/MagicTracking/actions/permissions/artifact-and-log-retention` was refused (`403`, "Access to this GitHub Actions path is not permitted through this proxy"), and `docs.github.com` is outside the session's allowed network, so the 90 days is GitHub's documented default for artifacts and logs (a public repository can set 1 to 90 days) as Ops knows it, not a value read that day. The owner can confirm it under the repository's **Settings → Actions → General → Artifact and log retention**. What was observed: the log of the repository's first run (2026-12-02) was still readable on 2026-12-19 (`gh api repos/HoloPollock/MagicTracking/actions/jobs/<job id>/logs`), so logs live at least 17 days. No workflow sets a shorter log retention (`retention-days` in `webkit.yml` covers its screenshot artifacts only).

The two workflows whose logs matter here:

- **Bootstrap first admin** (`bootstrap-admin.yml`): the log holds the new team ID and admin membership ID. The typed display name and team name are masked (#508, #535). Delete the run as in step 5 of [First admin bootstrap](#first-admin-bootstrap).
- **Set feature flag** (`set-flag.yml`): the log holds the flag key, on or off, and the scope (see [Turn a flag on or off](#turn-a-flag-on-or-off)). The typed team or membership ID is masked since #535; runs before 2026-12-21 can show it. No names. Delete a run the same way (the run page → **⋯ → Delete workflow run**) when an ID in it should not stay readable.

**Erase member** runs are deleted after every use: step 6 of [Account deletion requests](#account-deletion-requests). The repository is public, so until a run is deleted or its log expires, anyone signed in to GitHub can read it.

**Production** (done 2026-12-12, at go-live: the owner): the same workflow has a `main` target (#398) that requires a typed confirmation (`bootstrap production`) and the `production` GitHub environment, as `migrate.yml` does. The owner signed in once on `https://mtgmatchtracking.net`, then ran it (run 48977753877; its log showed the typed names, so the run has been deleted, #508). A second run refuses, because a membership now exists.

## Account deletion requests

A member can ask for their account to be deleted (owner decision #232 2A; the privacy page says how to ask). The command is `bun server/cli/erase-member.run.ts <membership-id>` (`server/cli/erase-member.ts`, #261). In one transaction it deletes the member's sign-in (user, provider accounts, sessions, and the hashed email) and turns every membership of that person into a removed **Former member**. Matches, decks, and team totals stay. It refuses to remove a team's last active admin, and a second run changes nothing.

Agents' sandboxes can't reach Neon's database hosts, and this deletes production data, so **the owner runs it** with the **Erase member** workflow (`.github/workflows/erase-member.yml`, owner-only file, #327 and #328). Never put the requester's name, email, or message in GitHub issues, PRs, commits, or this runbook.

1. **Where requests arrive:** the deletion contact the owner sets on the privacy page (#268). Only the owner reads it.
2. **Confirm it's really that member, before deleting anything.** The app keeps no readable email, so check through the team:
   - The requester names their team, their display name in the app, and the provider they sign in with (Google or Discord).
   - The team's admin confirms, outside the app, that this person is the one behind that display name. If the requester is the only admin, they first make someone else admin (the CLI refuses otherwise), and that admin confirms.
   - If anything doesn't match, don't delete; reply asking for the missing detail.
3. **Run it:** GitHub **Actions → Erase member → Run workflow** on `main`, target `production`, the team name and display name exactly as the app shows them, and `confirm` typed as `erase <team name> / <display name>`. The workflow masks both names and the `confirm` text in its log (#535), finds exactly one membership with a sign-in for that team and name (or stops, changing nothing), and runs the command.
4. **Confirm the result** in the run's summary: before and after counts of the member's user, account, and session rows; "memberships still linked to a sign-in: 0"; the membership now shows `Former member | removed`; and "totals unchanged: yes". The run fails if any of these don't hold.
5. **Note it privately for 7 days:** write down only the membership ID (the run's summary shows it) and today's date, somewhere only you can read, never on GitHub. If production is restored to an earlier point in that time, this says whom to erase again ([Restoring production](#restoring-production)). Delete the note after 7 days.
6. **Delete the workflow run** (the run page → **⋯ → Delete workflow run**), so its inputs don't stay in Actions.
7. **Reply** to the requester: "Your MagicTracking sign-in has been deleted. Your past matches stay in your team's history as "Former member". If you sign in again, you'll need a new invite." Then delete the request message if it's no longer needed.

**Rehearsal** (no real data): the same workflow with target `rehearsal` makes a throwaway branch of `dev` (expires in 2 h), seeds the synthetic data, erases seed member "Test Player C", runs the same checks, and deletes the branch. Run it after any change to the erase command or the membership schema. Last run: 2026-12-21, green, after #535 changed the workflow ([run 50907829579](https://github.com/HoloPollock/MagicTracking/actions/runs/50907829579)).

Logs: runtime logs never contain names or emails (see Observability), and Vercel deletes them after its retention period (up to 30 days: see Observability → Retention, #512).

## Turn a flag on or off

Feature flags are the only way to dark-launch (spike #260, BACKEND_ARCHITECTURE §11). Every flag is declared in `shared/flags.ts`, is **off** unless a row turns it on, and is decided by the server. Changing one needs no deploy: it takes effect on each viewer's next `/api/v1/bootstrap`.

- **Who may ask:** only the owner, in a comment that passes the verified-approval checks in agents/README.md §4, naming the flag, on or off, and the scope. Ops never flips a production flag on its own judgment or on another agent's request.
- **The command** (`server/cli/set-flag.run.ts`, connects to `DATABASE_URL`, one transaction, prints IDs only):

  | Scope                | Command                                                                     |
  | -------------------- | --------------------------------------------------------------------------- |
  | Everyone             | `bun server/cli/set-flag.run.ts <key> on\|off`                              |
  | One team             | `bun server/cli/set-flag.run.ts <key> on\|off --team <team id>`             |
  | One member (testing) | `bun server/cli/set-flag.run.ts <key> on\|off --membership <membership id>` |

  A membership row beats a team row, which beats the global row. Running the same command twice changes nothing. An unknown key, a malformed id, or an id that doesn't exist is refused and changes nothing. Setting `off` keeps the row (an explicit off); retiring a flag removes rows (below).

- **Where it runs:** agents' sandboxes can't reach Neon's database hosts, so the command runs in GitHub Actions, like the first-admin bootstrap: **Actions → Set feature flag → Run workflow** (`.github/workflows/set-flag.yml`, owner-only file; #285). Pick the flag, on or off, and the scope (with an id for team or member). The job resolves the `dev` connection string from the Neon API (masked), runs the command, and prints the flag rows (key, scope, on/off) after the change. It shares the `db-migrations` concurrency group.
- **`dev` (previews and staging):** standing approval; synthetic data only.
- **Production** (only on a verified owner request, above): run the workflow with target **`main`** and type exactly `set flag production` in the **confirm** field (#491). The job runs in the `production` GitHub environment and refuses to start without the typed confirmation. Post the workflow run link and the `bootstrap` result on the owner's issue. From an agent session: `gh api -X POST repos/HoloPollock/MagicTracking/actions/workflows/set-flag.yml/dispatches -f ref=main -f 'inputs[target]=main' -f 'inputs[confirm]=set flag production' -f 'inputs[key]=<key>' -f 'inputs[value]=on' -f 'inputs[scope]=global'` (add `-f 'inputs[id]=<id>'` for `team` or `membership`).
- **Rehearsed** on `dev`, 2026-12-07: `example` on globally ([run](https://github.com/HoloPollock/MagicTracking/actions/runs/47927806704), row shows `t`), then off ([run](https://github.com/HoloPollock/MagicTracking/actions/runs/47928012390), row shows `f`).
- **Rehearsed in production**, 2026-12-17 (#460, owner-approved [option a](https://github.com/HoloPollock/MagicTracking/issues/460#issuecomment-7804305793)): `example` on globally ([run](https://github.com/HoloPollock/MagicTracking/actions/runs/50041892833), row shows `t`), then off about a minute later ([run](https://github.com/HoloPollock/MagicTracking/actions/runs/50042118602), row shows `f`). `example` guards only a test route that production never serves, so no viewer saw a change. Agent sessions can't sign in, so they can't read `bootstrap` themselves: the rows the workflow prints are what `bootstrap` reads on the next request (integration test `bootstrap.test.ts`).
- **Check the result:** the workflow's last step lists the rows. On the app, a signed-in viewer's `GET /api/v1/bootstrap` shows `flags.<key>` as `true` or `false`; a route guarded with `requireFlag` answers 404 while the flag is off for that viewer.

## Flag policy

Owner-approved on spike [#381](https://github.com/HoloPollock/MagicTracking/issues/381#issuecomment-7658785680) (2026-12-15) and agents/README.md §6b. After go-live, a half-built or risky feature merges switched off, and only the owner turns it on in production.

**Needs a flag:**

- a new screen, route or navigation entry;
- a change to what is saved or how saving works (new or changed fields, validation, conflict handling, deletes);
- a change to permissions or who can see what;
- a feature delivered over several PRs (the flag stays off until the last one merges).

**No flag:**

- copy and wording, styles, and layout fixes that keep behaviour;
- bug fixes that restore specified behaviour;
- refactors, tests, logging, docs, ops and CI;
- backend-only work that no released screen calls yet. The route still uses `requireFlag` if it will be called from a flagged screen.

**A flag doesn't replace expand-then-contract migrations.** A flag can't hide a migration: schema changes stay backward compatible (expand, then contract), and the app must work with the flag off on the new schema. Additive migrations follow the [migration release step](#migration-release-step) as today.

| Step                  | Who                                                                            | What                                                                                                                                                                                                                                          |
| --------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Decide                | Planner                                                                        | The ticket says `Flag: <key>` or `Flag: none (reason)`, using the rule above.                                                                                                                                                                 |
| Add                   | Dev (the lane that owns the screen; backend adds the key if it owns the route) | Add `<key>` to `FLAGS` in `shared/flags.ts` with a description and the ticket number. Guard the server route with `requireFlag` and the UI with `useFlag`. Off by default, because there's no row.                                            |
| Test                  | Dev, then QA                                                                   | Tests cover **both** states: off means the entry point is hidden and the route returns 404; on means the feature works. For a manual preview check, Ops turns the flag on for one synthetic membership on `dev` (standing approval).          |
| Turn on in production | Owner asks, Ops runs                                                           | A verified owner comment (README §4) naming the flag, on or off, and the scope. Suggested order: the owner's own membership, then the team, then global. Ops posts the workflow run and the `bootstrap` result.                               |
| Watch                 | Ops                                                                            | The [daily production check](#daily-production-check) covers error rate and slow routes of the guarded routes for 7 days after a flag goes on, reported in the `board` issue. To turn it off, the owner asks and Ops runs it, with no deploy. |
| Retire                | Planner opens a ticket; Dev removes the code; Ops prunes rows                  | 7 days after global-on with no regressions: remove the `requireFlag`/`useFlag` checks and the key, then prune rows on `dev`, then production ([Retire a flag](#retire-a-flag)).                                                               |
| Limit                 | Planner                                                                        | At most **3** live flags at once. A new one waits until one retires, so flags don't pile up as dead branches.                                                                                                                                 |

## Daily production check

Once a day, Ops checks production and posts the result as one comment on the `board` issue (#10):

- The latest production deployment is `READY`, and its commit.
- `https://mtgmatchtracking.net/api/v1/health` and `/api/v1/health/db` answer 200 (note the migration hash); an unknown `/api/*` path answers JSON 404; deep links such as `/t/<id>/log` answer 200; signed-out API calls answer 401 JSON with `private, no-store`.
- The `purge-expired` schedule ran (see [Scheduled jobs](#scheduled-jobs)).
- Error rate and slow routes for the last 24 h ([Observability](#observability)).
- Challenges from Vercel's automatic protection in the last 24 h: `vercel.firewall_action.count` by `wafAction` and `asnName` ([how to query it](#challenges-from-vercels-automatic-protection)). Cloud networks are usually our own tests; report a challenge on a home or mobile network, because it may be a real visitor.
- **Guarded routes of any flag turned on in the last 7 days: error rate and slow routes**, reported in the `board` issue (see [Flag policy](#flag-policy)).
- **No typed names in workflow logs** (#508): `bash scripts/ops/check-workflow-inputs.sh` on an up-to-date `main` (see [First admin bootstrap](#first-admin-bootstrap)). On a `FAIL` line, post it in that day's `board` comment and give the owner the fix as a diff; the workflows are owner-only files.
- **Logs are not kept longer than promised** (#512): `VERCEL_TOKEN=proxy-injected bash scripts/ops/check-log-retention.sh`. It asks Vercel for runtime log lines and request records from 31 to 32 days ago and prints `OK …` when none come back.
  - `FAIL …` means records older than the promised 30 days are still readable: open a `type:bug` + `lane:ops` issue with the output and put the line in that day's `board` post. Don't change a Vercel setting to fix it without the owner (see [Observability](#observability) → Retention).
  - Exit 1 goes with every `FAIL` line, even when a later read then fails (an `ERROR` line after the `FAIL`): the finding is proven either way.
  - Exit 2 means the check couldn't tell: no credential, an API error, a partial answer, or no records in the last 24 hours (the control read that shows an empty answer means "nothing there"). A failed read prints the last lines of the CLI's own error under the `ERROR` line, with the token blanked out.
  - Limit: Vercel refuses a window that starts more than 32 days ago, so the check sees only that one day past the limit. `RETENTION_DAYS=<n>` checks a shorter figure. Its cases: `bash scripts/ops/check-log-retention.test.sh`.
- **No third-party tracking** (#496, spike #379), from the repository root on an up-to-date `main`:
  - `bash scripts/ops/check-no-tracking.sh . https://mtgmatchtracking.net` checks runtime dependencies against a tracker denylist, external `<script>`/`<link>` tags in `index.html` and the served `/`, tracker endpoints in `.output/public` (run `bun run build` first to include it; skipped otherwise), and that CSP `script-src` and `connect-src` are exactly `'self'` in `vercel.json` and on the live header.
  - `VERCEL_TOKEN=proxy-injected bash scripts/ops/check-vercel-tracking.sh` reads the project's Web Analytics and Speed Insights state and the team's log drains through the Vercel API (the proxy injects the token; it is never printed) and compares them with [Observability](#observability): Web Analytics disabled after it was enabled, Speed Insights never enabled, no drains. Exit 2 means it couldn't read the API (no credential or an API error), not that the check passed.
  - Both print `OK …` and exit 0 when clean. On any `FAIL` line: open a `type:bug` issue in the owning lane (`lane:ops` for a Vercel setting or the CSP, otherwise the lane that added it) with the output, and put the `FAIL` lines in that day's `board` post. Don't change the setting back or edit the denylist without an owner decision (#232 item 4A).

## Retire a flag

After a flag has been on for everyone and nobody wants it off again (spike #260):

1. **Remove the checks** (a developer ticket): delete the `requireFlag` / `useFlag` calls so the feature is always on.
2. **Delete the key** from `FLAGS` in `shared/flags.ts` (same ticket). Typecheck catches any leftover use.
3. **Delete its rows** once that change is deployed: run the workflow with **prune**, which runs `bun server/cli/set-flag.run.ts --prune` and deletes rows for every key that is no longer declared. Run it on `dev` first, then on production (after go-live, same rules as above). It prints how many rows it deleted.

## Red-before-green check

`scripts/ops/red-before-green.sh` checks that a PR's new tests fail on the code before the change (spike #385, ticket #423). Run it from the repository root after `bun install --frozen-lockfile`; it needs `git` and `jq`, and takes seconds.

- **On a PR checkout:** `bash scripts/ops/red-before-green.sh HEAD "$(git merge-base origin/main HEAD)"`. **On a merged PR:** `bash scripts/ops/red-before-green.sh <squash-sha>` (the base defaults to its parent).
- It runs the head's new, changed, and renamed `*.test.ts` files on the base code in a temporary worktree (removed afterwards) and prints each new test as `RED (ok)`, `GREEN-ON-BASE`, or `SKIPPED` (`it.skip`/`it.todo`: it never ran, so it proves nothing). A renamed file is compared with its old path, so only its new tests are listed. The last line is `base=… head=… new tests: N red, M green-on-base, K skipped`. Exit 1 if any test is green on base. **Exit 2 means the result can't be trusted** (`jq` or `node_modules` missing, Vitest wrote no results, or a test file is missing from them): fix the cause and run it again; never read it as a pass.
- **Limits:** "new" means a new test name, so an existing test whose body changed but whose name didn't is not checked: break the code by hand for those. A new helper or fixture that isn't a `*.test.ts` file is not copied to base, so a test that imports it shows as one whole-file `RED (ok)`.
- `tests/integration/**` is skipped (it needs Postgres) and named in the output; check those the old way, by briefly breaking the code.
- **Accepted reasons for a `GREEN-ON-BASE` test,** listed in the PR's `## Red-before-green` section: **refactor** (a test moved or renamed, behaviour unchanged), **test-only PR** (the diff touches nothing outside `tests/**`; the script prints `test-only PR: green-on-base expected` and exits 0), or **already-correct edge case** (one reason per test). A new test that passes on base in a bug-fix PR is not accepted: it doesn't reproduce the bug.

## Owner to-do list

- [x] Vercel team chosen: Goodbyte.
- [x] Vercel GitHub app installed on `HoloPollock/MagicTracking`; Vercel's GitHub login reconnected.
- [x] Team-scoped Vercel API token saved through the Ops secure form.
- [x] Two-factor authentication on the Vercel account and required for the Neon organization (owner, 2026-12-03).
- [x] Neon installed from the Vercel Marketplace (`neon-erin-island`, Free at install, now Launch, `pdx1`) and connected to `magictracking`.
- [x] Staging approved (#147, 2026-12-04): custom environment `staging` at `magictracking-staging.vercel.app`.
- [x] Google and Discord OAuth clients for staging, scoped to `staging` only; both sign-ins work (#147, 2026-12-05).
- [x] First admin on staging bootstrapped (owner, via Google, 2026-12-05).
- [x] Production Google and Discord OAuth clients for `https://mtgmatchtracking.net`, scoped to Production only (owner, 2026-12-08, #233).
- [x] Production domains attached and verified on Vercel DNS: `mtgmatchtracking.net` (canonical) and `www.mtgmatchtracking.net` (308 to it) (owner, 2026-12-08, #233).
- [x] Add the **Erase member** workflow from #265 (owner, #327 and #328); rehearsal green on 2026-12-08.
- [x] Go-live approved (owner, 2026-12-12, #306).
- [x] Production first admin bootstrapped (owner, 2026-12-12): `main` target added to `bootstrap-admin.yml` (#398), then run 48977753877 succeeded.
- [x] Vercel waits for the production migration (owner, 2026-12-24, #442): Deployment Check on `production-release`, under Settings → Build and Deployment → Deployment Checks.
- [x] Deleted `Bootstrap first admin` runs 48977753877 and 47583265831, whose public logs showed the typed names, and masked typed names and ids in `bootstrap-admin.yml`, `erase-member.yml`, and `set-flag.yml` (owner, #535, #508).

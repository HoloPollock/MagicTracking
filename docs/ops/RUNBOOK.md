# MagicTracking operations runbook

Maintained by the Ops agent (`agents/ops.md`). It records how MagicTracking runs on Vercel. **Variable names only: never values, tokens, or connection strings.**

Status (2026-12-02): the `magictracking` Vercel project exists and is linked to GitHub (#16). Production is **not live**: nobody uses it until the owner approves go-live.

## Vercel account

| Item                  | Value                                                                                                                                                            |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Team                  | **Goodbyte** (slug `goodbyte`), confirmed by the owner on #10, 2026-12-02                                                                                        |
| Project               | `magictracking` (`prj_lXBCGket20WGxJudIJDGGFf0J3Qc`), the only MagicTracking project; a second one needs the owner                                               |
| Git repository        | `HoloPollock/MagicTracking`, production branch `main`                                                                                                            |
| Function region       | `iad1` (Washington, D.C.), to sit next to a Neon database in AWS `us-east-1`. Revisit once Neon is installed                                                     |
| Node.js               | `24.x`, matching `.nvmrc` and `package.json` `engines`                                                                                                           |
| Install command       | `bun install --frozen-lockfile`                                                                                                                                  |
| Framework preset      | `nitro` (Nitro 3 RC Vite plugin, #3 option b). On Vercel, Nitro emits `.vercel/output` (Build Output API v3)                                                     |
| Build command         | `bun run build` (`vite build`)                                                                                                                                   |
| Deployment protection | Vercel Authentication on all deployments except custom domains (`all_except_custom_domains`), so previews and `*.vercel.app` production URLs need a Vercel login |

The Goodbyte team also hosts unrelated live sites. Ops touches only the `magictracking` project.

## Access for the Ops agent

- **Connector:** the Vercel connector (read: teams, projects, deployments, logs).
- **CLI:** `bunx vercel@68.2.0 <command> --scope goodbyte --token proxyinjected`
  - The real token is a network secret for `api.vercel.com` on the Ops cloud environment. The proxy injects it into every request.
  - The placeholder is `proxyinjected` without a dash: the CLI rejects `--token` values that contain `-`.
  - Set `VERCEL_TELEMETRY_DISABLED=1`, because the environment blocks `telemetry.vercel.com`.
- **Token:** team-scoped to Goodbyte, with an expiry. The owner rotates it at vercel.com/account/settings/tokens and saves the new one through the Ops session's secure form.

## Environments

| Environment | Where                                                                                   | Database                                      | Who uses it                             |
| ----------- | --------------------------------------------------------------------------------------- | --------------------------------------------- | --------------------------------------- |
| Production  | `main` → production deployment. Custom domain at go-live                                | Neon main branch. Real data. Isolated         | Nobody until the owner approves go-live |
| Staging     | Stable domain (for example `staging.<domain>`) on a preview branch, for OAuth callbacks | Own Neon branch, synthetic data               | Owner and agents, auth testing          |
| Preview     | One per PR, `*.vercel.app`, behind Vercel deployment protection                         | Per-branch Neon database, synthetic data only | Agents (QA, Auditor), owner             |
| Development | Local `bun run dev`                                                                     | Local / embedded Postgres (decided in #4)     | Developers                              |

Preview hostnames change, so they never get production OAuth callbacks (BACKEND_ARCHITECTURE §10). Auth is tested end-to-end on staging.

### Variable names and scopes

| Name                    | Production | Preview / Staging |       Development       | Source                                                     |
| ----------------------- | :--------: | :---------------: | :---------------------: | ---------------------------------------------------------- |
| `DATABASE_URL`          |     ✓      |         ✓         |        ✓ (local)        | Neon integration (pooled)                                  |
| `DATABASE_URL_UNPOOLED` |     ✓      |         ✓         |        ✓ (local)        | Neon integration (migrations only)                         |
| `BETTER_AUTH_SECRET`    |     ✓      |   ✓ (different)   |      local `.env`       | Generated by Ops, piped into `vercel env add`, never shown |
| `BETTER_AUTH_URL`       |     ✓      |  ✓ (staging URL)  | `http://localhost:5173` | Non-secret, set by Ops                                     |
| `GOOGLE_CLIENT_ID`      |     ✓      |  ✓ (staging app)  |        optional         | Owner enters it                                            |
| `GOOGLE_CLIENT_SECRET`  |     ✓      |  ✓ (staging app)  |        optional         | Owner enters it; Ops never sees it                         |
| `DISCORD_CLIENT_ID`     |     ✓      |  ✓ (staging app)  |        optional         | Owner enters it                                            |
| `DISCORD_CLIENT_SECRET` |     ✓      |  ✓ (staging app)  |        optional         | Owner enters it; Ops never sees it                         |

No secret ever uses a `VITE_` prefix.

## Database wiring

To do (#16 and later): Neon is installed from the Vercel Marketplace by the owner. Preview and staging databases are Neon branches seeded with synthetic data. Record the branch-per-preview setting and which parent branch previews copy from.

## Migration release step

To do: written when the first migration lands. Rule: migrations never run from a build or a request handler. Order: preview/staging first, then production in one serialized step, and production only after go-live approval.

## Rollback

To do (#16): `vercel rollback` / promote of a previous preview deployment. Production rollback needs the owner until go-live.

## First admin bootstrap

To do: written with the auth tickets.

## Owner to-do list

- [x] Vercel team chosen: Goodbyte.
- [x] Vercel GitHub app installed on `HoloPollock/MagicTracking`; Vercel's GitHub login reconnected.
- [x] Team-scoped Vercel API token saved through the Ops secure form.
- [ ] Turn on two-factor authentication on the Vercel account (vercel.com/account/settings/authentication). Recommended.
- [ ] Later: install Neon from the Vercel Marketplace on the Goodbyte team, free plan. Ops will ask.
- [ ] Later: Google and Discord OAuth apps for staging and production. Ops will send the exact callback URLs.
- [ ] Later: custom domain and DNS.
- [ ] Later: approve go-live.

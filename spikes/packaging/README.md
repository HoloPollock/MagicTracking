# Backend packaging spike (issue #3) — throwaway, never merge

Three minimal builds of the same app: a Vue SPA with a nested route (`/matches/:id`) plus
`GET /api/v1/health`, a JSON 404 for any unknown `/api/**`, and `GET /api/v1/tx-demo`, which
runs one committing and one rolling-back transaction through `pg` (the production driver)
against PGlite's Postgres socket server. No cloud, no secrets.

| Dir           | Option                                   | Versions                                    |
| ------------- | ---------------------------------------- | ------------------------------------------- |
| `nitropack2/` | (a) stable `nitropack` + Vite SPA        | nitropack 2.14.0, vite 8.3.8                |
| `nitro3/`     | (b) `nitro` 3 RC with `nitro/vite`       | nitro 3.0.261103-rc, vite 8.3.8             |
| `nuxt/`       | (c) Nuxt with `ssr: false`               | nuxt 4.7.1 (nitropack 2.14.0, vite 8.4.1)   |

Shared: `common/spa` (SPA), `common/txdemo.ts` (transactions), `verify.sh` (checks).

## Reproduce

```bash
cd spikes/packaging && bun install && (cd nitropack2 && bun install) && (cd nitro3 && bun install) && (cd nuxt && bun install)
node node_modules/.bin/pglite-server --port=55432 --max-connections=4 &
cd nitropack2 && bun run build && PORT=3000 node .output/server/index.mjs &
./verify.sh http://localhost:3000        # repeat per option; `bun run build:vercel` for Vercel output
```

The recommendation and full results are on issue #3.

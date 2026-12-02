# API routes

Reserved for TypeScript HTTP adapters under `/api/auth` and `/api/v1`.

Handlers will validate and authorize requests before calling backend services. Nitro serves every file here under `/api` (see `vite.config.ts`): `v1/health.get.ts` and the `[...].ts` JSON 404 catch-all.

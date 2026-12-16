import vue from '@vitejs/plugin-vue'
import { nitro } from 'nitro/vite'
import { defineConfig } from 'vite'

// One Vite process serves the SPA and the API in dev; `vite build` emits `.output/`.
export default defineConfig({
  plugins: [
    vue(),
    nitro({
      // Route files live in server/api/** and serve /api/**. Never a root api/ folder: Vercel
      // would also build it as standalone functions that shadow Nitro's (#62).
      serverDir: './server',
      compatibilityDate: '2026-11-01',
      handlers: [
        { route: '/api/**', middleware: true, handler: './server/utils/request-id-middleware.ts' },
        // Mutations under /api/v1 must come from the app's origin; Better Auth checks its own.
        {
          route: '/api/v1/**',
          middleware: true,
          handler: './server/utils/same-origin-middleware.ts',
        },
        // After the two above, so its 401/403/404 get a request ID and cross-site mutations are
        // refused before any membership read (#476).
        {
          route: '/api/v1/teams/**',
          middleware: true,
          handler: './server/utils/team-path-middleware.ts',
        },
      ],
      errorHandler: './server/utils/error-handler.ts',
      // API JSON is private: never cached by shared caches or CDNs (FRONTEND_ARCHITECTURE §4).
      routeRules: { '/api/**': { headers: { 'cache-control': 'private, no-store' } } },
    }),
  ],
})

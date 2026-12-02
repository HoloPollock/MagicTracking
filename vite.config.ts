import vue from '@vitejs/plugin-vue'
import { nitro } from 'nitro/vite'
import { defineConfig } from 'vite'

// One Vite process serves the SPA and the API in dev; `vite build` emits `.output/`.
export default defineConfig({
  plugins: [
    vue(),
    nitro({
      // The repo root, so `api/**` files become `/api/**` routes (BACKEND_ARCHITECTURE §3).
      serverDir: './',
      compatibilityDate: '2026-11-01',
      handlers: [
        { route: '/api/**', middleware: true, handler: './server/utils/request-id-middleware.ts' },
      ],
      errorHandler: './server/utils/error-handler.ts',
      // API JSON is private: never cached by shared caches or CDNs (FRONTEND_ARCHITECTURE §4).
      routeRules: { '/api/**': { headers: { 'cache-control': 'private, no-store' } } },
    }),
  ],
})

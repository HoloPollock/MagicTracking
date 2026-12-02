import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

// The SPA is built by Vite into dist/; Nitro serves dist/ as public assets.
// In dev, Vite proxies /api to `nitropack dev` (two processes).
export default defineConfig({
  root: "../common/spa",
  plugins: [vue()],
  build: { outDir: new URL("./dist", import.meta.url).pathname, emptyOutDir: true },
  server: { proxy: { "/api": "http://localhost:3000" } },
});

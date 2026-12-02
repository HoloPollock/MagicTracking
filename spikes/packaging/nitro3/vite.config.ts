import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { nitro } from "nitro/vite";

// One Vite process serves the SPA and the API in dev; `vite build` emits .output/.
export default defineConfig({
  plugins: [vue(), nitro({ serverDir: "./server", compatibilityDate: "2026-11-01" })],
});

import { defineNitroConfig } from "nitropack/config";

export default defineNitroConfig({
  srcDir: "server",
  compatibilityDate: "2026-11-01",
  publicAssets: [{ dir: "../dist", maxAge: 0 }],
  serverAssets: [{ baseName: "spa", dir: "../dist" }],
});

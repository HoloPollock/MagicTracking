import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'

// A remote TEST_DATABASE_URL (Neon's pooler in CI) costs network round trips per query (#351).
const dbHost = process.env.TEST_DATABASE_URL && new URL(process.env.TEST_DATABASE_URL).hostname
const remoteDb = !!dbHost && !['localhost', '127.0.0.1', '[::1]'].includes(dbHost)

export default defineConfig({
  plugins: [vue()],
  test: {
    environment: 'node',
    projects: [
      { extends: true, test: { name: 'unit', include: ['tests/unit/**/*.test.ts'] } },
      {
        extends: true,
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
          globalSetup: ['tests/integration/db/global-setup.ts'],
          ...(remoteDb && { testTimeout: 30_000, hookTimeout: 60_000 }),
        },
      },
    ],
  },
})

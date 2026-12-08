import { defineConfig, devices } from '@playwright/test'

// Not Vite's preview port, so a stray `vite preview` can't stand in for the built app.
const port = 4187
const baseURL = `http://127.0.0.1:${port}`

export default defineConfig({
  testDir: 'tests/e2e',
  forbidOnly: !!process.env.CI,
  use: { baseURL },
  projects: [
    {
      name: 'mobile',
      // A Chromium phone (touch, mobile user agent) at the design system's 390px width.
      use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } },
    },
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
    // Safari's engine (WebKit) on an iPhone at 390 wide. CI only: agent sessions have no WebKit.
    ...(process.env.PW_WEBKIT === '1' || process.env.CI
      ? [
          {
            name: 'mobile-safari',
            use: { ...devices['iPhone 14'], viewport: { width: 390, height: 664 } },
          },
        ]
      : []),
  ],
  // The built app, not the dev server, so routing matches what ships. Always a fresh build.
  webServer: {
    command: 'bun run build && bun run start',
    env: { HOST: '127.0.0.1', PORT: String(port) },
    url: `${baseURL}/api/v1/health`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
})

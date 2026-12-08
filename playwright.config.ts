import { defineConfig, devices } from '@playwright/test'

// Not Vite's preview port, so a stray `vite preview` can't stand in for the built app.
const port = 4187
// PW_BASE_URL runs the suite against a deployed URL (a preview or staging) instead of a local build.
const deployedURL = process.env.PW_BASE_URL
const baseURL = deployedURL || `http://127.0.0.1:${port}`
// Vercel's Protection Bypass for Automation; the cookie keeps page navigations past protection too.
// Only for a deployed URL, never the local build. The CSP keeps every page request on that origin.
const bypass = deployedURL && process.env.VERCEL_AUTOMATION_BYPASS_SECRET

export default defineConfig({
  testDir: 'tests/e2e',
  forbidOnly: !!process.env.CI,
  use: {
    baseURL,
    ...(bypass && {
      extraHTTPHeaders: {
        'x-vercel-protection-bypass': bypass,
        'x-vercel-set-bypass-cookie': 'true',
      },
      // Traces record request headers, so they stay off while the secret is in use (a CLI --trace still wins).
      trace: 'off',
    }),
  },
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
    // Safari's engine (WebKit) on an iPhone 14, whose viewport is already 390 wide. CI only: agent sessions have no WebKit.
    ...(process.env.PW_WEBKIT === '1' || process.env.CI
      ? [
          {
            name: 'mobile-safari',
            use: devices['iPhone 14'],
          },
        ]
      : []),
  ],
  // The built app, not the dev server, so routing matches what ships. Always a fresh build.
  // With PW_BASE_URL nothing is built: the deployment is tested as it is.
  ...(!deployedURL && {
    webServer: {
      command: 'bun run build && bun run start',
      env: { HOST: '127.0.0.1', PORT: String(port) },
      url: `${baseURL}/api/v1/health`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  }),
})

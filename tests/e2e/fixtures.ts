import { test as base } from '@playwright/test'

export { expect, type Locator, type Page, type Request, type Route } from '@playwright/test'

/**
 * Every spec imports `test` from here. Any `/api/v1/**` request that no spec-level stub handled
 * gets a 501 and fails the test, naming the method and path, so a missing stub can never let a
 * test pass by reaching the real backend (#449). Spec stubs are registered after this one, so
 * Playwright tries them first; a stub passes a request on to this guard with `route.fallback()`.
 *
 * Off when `PW_BASE_URL` runs the suite against a deployment (#347): it runs the same app code,
 * so the local run already proves every call is stubbed. A test that means to reach the real API
 * turns it off with `test.use({ apiGuard: false })`.
 */
export const test = base.extend<{ apiGuard: boolean; unstubbedApi: void }>({
  apiGuard: [!process.env.PW_BASE_URL, { option: true }],
  unstubbedApi: [
    async ({ context, apiGuard }, use) => {
      const missed: string[] = []
      if (apiGuard) {
        // On the context, so every page is guarded; a page's own routes still run first.
        await context.route('**/api/v1/**', (route) => {
          const request = route.request()
          const call = `${request.method()} ${new URL(request.url()).pathname}`
          missed.push(call)
          return route.fulfill({
            status: 501,
            json: { error: { code: 'unstubbed', message: call, requestId: 'e2e' } },
          })
        })
      }
      await use()
      if (missed.length) {
        throw new Error(`Unstubbed API call(s), add a stub: ${[...new Set(missed)].join(', ')}`)
      }
    },
    { auto: true },
  ],
})

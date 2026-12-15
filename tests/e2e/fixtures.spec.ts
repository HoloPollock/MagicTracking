import { test } from './fixtures'

// The guard itself (#449): an unstubbed API call must fail the test, so this one is expected to.
test('an unstubbed API call fails the test', async ({ page, apiGuard }) => {
  test.skip(!apiGuard, 'the guard is off against a deployment')
  test.fail()
  await page.goto('/privacy')
  await page.evaluate("fetch('/api/v1/not-stubbed')")
})

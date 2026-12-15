import { expect, test } from './fixtures'

// The guard itself (#449): an unstubbed API call gets its 501 and must fail the test. The 501 is
// asserted before `test.fail()`, so a missing guard fails here for real; after it, only the
// guard's teardown check can supply the expected failure.
test('an unstubbed API call fails the test', async ({ page, apiGuard }) => {
  test.skip(!apiGuard, 'the guard is off against a deployment')
  await page.goto('/privacy')
  const status = await page.evaluate<number>("fetch('/api/v1/not-stubbed').then((r) => r.status)")
  expect(status).toBe(501)
  test.fail()
})

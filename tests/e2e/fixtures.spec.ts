import { expect, test } from './fixtures'

// The guard itself (#449): an unstubbed API call gets its 501 and must fail the test, so this test
// is expected to fail, and only the guard's teardown check can fail it.
test('an unstubbed API call fails the test', async ({ page, apiGuard }) => {
  test.skip(!apiGuard, 'the guard is off against a deployment')
  test.fail()
  await page.goto('/privacy')
  const status = await page.evaluate<number>("fetch('/api/v1/not-stubbed').then((r) => r.status)")
  expect(status).toBe(501)
})

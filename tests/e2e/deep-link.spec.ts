import { expect, test } from '@playwright/test'

test('a nested route loads directly and survives a reload', async ({ page }) => {
  await page.goto('/matches/abc')
  await expect(page.getByRole('heading', { level: 1, name: 'Match' })).toBeVisible()

  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Match' })).toBeVisible()
})

test('a missing API route returns a JSON 404, not the app shell', async ({ page }) => {
  // A browser navigation sends `Accept: text/html`, the case an SPA fallback would answer.
  const res = await page.goto('/api/v1/does-not-exist')

  expect(res?.status()).toBe(404)
  expect(res?.headers()['content-type']).toContain('application/json')
  expect(await res?.json()).toMatchObject({ error: { code: 'not_found' } })
  await expect(page.locator('#app')).toHaveCount(0)
})

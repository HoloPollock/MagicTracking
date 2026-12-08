import { expect, test, type Page } from '@playwright/test'

// A signed-in member, shaped like the bootstrap contract (#39), until the real endpoint exists.
const bootstrap = {
  viewer: {
    membershipId: '11111111-1111-4111-8111-111111111111',
    displayName: 'Sam',
    role: 'member',
  },
  team: { name: 'Test Team' },
  capabilities: { canInvite: false, canManageMembers: false, canManageArchetypes: false },
  formats: [],
  decks: [],
  rememberedDeckId: null,
  archetypes: [],
  flags: { example: false },
}

const signedIn = (page: Page) =>
  page.route('**/api/v1/bootstrap', (route) => route.fulfill({ json: bootstrap }))

test('a nested route loads directly and survives a reload', async ({ page }) => {
  await signedIn(page)
  await page.goto('/matches/abc')
  await expect(page.getByRole('heading', { level: 1, name: 'Match' })).toBeVisible()

  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Match' })).toBeVisible()
})

test('a signed-out visitor to a nested route lands on sign-in with a return path', async ({
  page,
}) => {
  await page.route('**/api/v1/bootstrap', (route) =>
    route.fulfill({
      status: 401,
      json: { error: { code: 'unauthenticated', message: 'Sign in.', requestId: 'e2e' } },
    }),
  )
  await page.goto('/matches/abc')

  await expect(page.getByRole('heading', { level: 1, name: 'MagicTracking' })).toBeVisible()
  expect(new URL(page.url()).searchParams.get('next')).toBe('/matches/abc')
})

test('a failed bootstrap offers Try again instead of the page', async ({ page }) => {
  await page.route('**/api/v1/bootstrap', (route) => route.fulfill({ status: 502, body: 'down' }))
  await page.goto('/matches/abc')

  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
  await expect(page.getByRole('navigation')).toHaveCount(0)
})

test('a missing API route returns a JSON 404, not the app shell', async ({ page }) => {
  // A browser navigation sends `Accept: text/html`, the case an SPA fallback would answer.
  const res = await page.goto('/api/v1/does-not-exist')

  expect(res?.status()).toBe(404)
  expect(res?.headers()['content-type']).toContain('application/json')
  expect(await res?.json()).toMatchObject({ error: { code: 'not_found' } })
  await expect(page.locator('#app')).toHaveCount(0)
})

import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

// The production CSP from vercel.json, so this test follows any change to it (#238, #240).
const vercel = JSON.parse(readFileSync('vercel.json', 'utf8')) as {
  headers: { headers: { key: string; value: string }[] }[]
}
const csp =
  vercel.headers.flatMap((h) => h.headers).find((h) => h.key === 'Content-Security-Policy')
    ?.value ?? ''
if (!csp) throw new Error('vercel.json has no Content-Security-Policy header')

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
  flags: { example: false, multiTeam: false },
}

/** Serves pages with the production CSP and records every violation the browser reports. */
async function withCsp(page: Page) {
  await page.route(
    (url) => !url.pathname.startsWith('/api/'),
    async (route) => {
      if (route.request().resourceType() !== 'document') return route.continue()
      const response = await route.fetch()
      await route.fulfill({
        response,
        headers: { ...response.headers(), 'content-security-policy': csp },
      })
    },
  )
  // A string, as this file is type-checked without DOM types.
  await page.addInitScript({
    content: `window.cspViolations = []
      document.addEventListener('securitypolicyviolation', (e) =>
        window.cspViolations.push(e.violatedDirective + ' ' + e.blockedURI))`,
  })
}
const violations = (page: Page) => page.evaluate<string[]>('window.cspViolations')

test('sign-in loads under the production CSP without a violation', async ({ page }) => {
  await withCsp(page)
  await page.goto('/login')
  await expect(page.getByRole('heading', { level: 1, name: 'MagicTracking' })).toBeVisible()
  expect(await violations(page)).toEqual([])
})

test('the privacy page loads under the production CSP without a violation', async ({ page }) => {
  await withCsp(page)
  await page.goto('/privacy')
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible()
  expect(await violations(page)).toEqual([])
})

test('signed-in pages, including lazy-loaded ones, run under the production CSP without a violation', async ({
  page,
}) => {
  await withCsp(page)
  await page.route('**/api/v1/bootstrap', (route) => route.fulfill({ json: bootstrap }))
  await page.goto('/')
  await expect(page.getByRole('navigation', { name: 'Main' }).first()).toBeAttached()
  // Client-side navigation loads the lazy route chunks (and their schemas) in this same page.
  for (const name of ['Results', 'Decks']) {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name }).first().click()
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  }
  expect(await violations(page)).toEqual([])
})

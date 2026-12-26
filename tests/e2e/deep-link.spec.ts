import { expect, test, type Page } from './fixtures'
import { E2E_TEAM_ID, ENERGY, ME, endpointPath, teamsList } from './logger-stub'
import { buildBootstrap } from '../builders/bootstrap'
import { buildListedMatch } from '../builders/matches'

const TEAM = `/t/${E2E_TEAM_ID}`

const bootstrap = buildBootstrap()

const match = buildListedMatch({
  id: 'e1000000-0000-4000-8000-000000000001',
  reporter: ME,
  deck: { id: ENERGY.id, name: ENERGY.name },
  format: ENERGY.format,
  ownArchetype: ENERGY.archetype,
  games: ['W', 'W'],
})

// The page's API calls; the guard in fixtures.ts fails the test on any other (#371).
const signedIn = (page: Page) =>
  page.route('**/api/v1/**', (route) => {
    const path = endpointPath(new URL(route.request().url()).pathname)
    if (path === '/teams') return route.fulfill({ json: teamsList() }) // the shell's switcher read
    if (path === '/bootstrap') return route.fulfill({ json: bootstrap })
    if (path === `/matches/${match.id}`) return route.fulfill({ json: match })
    return route.fallback()
  })

test('a nested route loads directly and survives a reload', async ({ page }) => {
  await signedIn(page)
  const loaded = async () => {
    await expect(page.getByRole('heading', { level: 1, name: 'Match details' })).toBeVisible()
    // The failed state shows the same h1; only the loaded match shows the deck.
    await expect(page.getByText(ENERGY.name)).toBeVisible()
  }
  await page.goto(`${TEAM}/matches/${match.id}`)
  await loaded()

  await page.reload()
  await loaded()
})

test('a signed-out visitor to a nested route lands on sign-in with a return path', async ({
  page,
}) => {
  await page.route('**/api/v1/teams/*/bootstrap', (route) =>
    route.fulfill({
      status: 401,
      json: { error: { code: 'unauthenticated', message: 'Sign in.', requestId: 'e2e' } },
    }),
  )
  await page.goto(`${TEAM}/matches/abc`)

  await expect(page.getByRole('heading', { level: 1, name: 'MagicTracking' })).toBeVisible()
  expect(new URL(page.url()).searchParams.get('next')).toBe(`${TEAM}/matches/abc`)
})

test('a failed bootstrap offers Try again instead of the page', async ({ page }) => {
  await page.route('**/api/v1/teams/*/bootstrap', (route) =>
    route.fulfill({ status: 502, body: 'down' }),
  )
  await page.goto(`${TEAM}/matches/abc`)

  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
  await expect(page.getByRole('navigation')).toHaveCount(0)
})

for (const [path, slow] of [
  ['/', '**/api/v1/teams'],
  [TEAM, '**/api/v1/teams/*/bootstrap'],
] as const) {
  test(`"Skip to content" during a slow first load of ${path} still opens the team`, async ({
    page,
  }) => {
    let answer!: () => void
    const answered = new Promise<void>((resolve) => (answer = resolve))
    await signedIn(page)
    await page.route(slow, async (route) => {
      await answered
      await route.fallback()
    })
    const asked = page.waitForRequest(slow)
    await page.goto(path)
    await asked
    await page.keyboard.press('Tab')
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/#main$/)
    answer()
    await expect(page.getByRole('heading', { level: 1, name: 'Log a match' })).toBeVisible()
  })
}

test.describe('the real server', () => {
  // This test asks the server itself, so the unstubbed-API guard is off.
  test.use({ apiGuard: false })

  test('a missing API route returns a JSON 404, not the app shell', async ({ page }) => {
    // A browser navigation sends `Accept: text/html`, the case an SPA fallback would answer.
    const res = await page.goto('/api/v1/does-not-exist')

    expect(res?.status()).toBe(404)
    expect(res?.headers()['content-type']).toContain('application/json')
    expect(await res?.json()).toMatchObject({ error: { code: 'not_found' } })
    await expect(page.locator('#app')).toHaveCount(0)
  })
})

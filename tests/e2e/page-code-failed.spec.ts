import { expect, test, type Page, type Request, type Route } from './fixtures'
import { E2E_TEAM_ID, endpointPath, signedInLogger, teamsList } from './logger-stub'
import { buildBootstrap } from '../builders/bootstrap'

const TEAM = `/t/${E2E_TEAM_ID}`
const TOKEN = 'e2e-synthetic-invite-token-6f1c2a9b'

const FAILURES = {
  refused: (route: Route) => route.fulfill({ status: 403, body: 'challenge' }),
  aborted: (route: Route) => route.abort('connectionreset'),
}

const signedIn = (page: Page) =>
  page.route('**/api/v1/**', (route) => {
    const path = endpointPath(new URL(route.request().url()).pathname)
    if (path === '/teams') return route.fulfill({ json: teamsList() })
    if (path === '/bootstrap') return route.fulfill({ json: buildBootstrap() })
    if (path === '/decks') return route.fulfill({ json: { decks: [] } })
    return route.fallback()
  })

/** Fails the page's own script until `allow`, and counts how often the document was asked for. */
async function blockScript(page: Page, chunk: string, fail: (route: Route) => Promise<void>) {
  const script = `**/assets/${chunk}-*.js`
  const seen = { documents: 0 }
  page.on('request', (request) => {
    if (request.isNavigationRequest()) seen.documents++
  })
  await page.route(script, fail)
  return { seen, allow: () => page.unroute(script, fail) }
}

const tryAgain = (page: Page) => page.getByRole('button', { name: 'Try again' })

async function expectFailureScreen(page: Page) {
  await expect(page.getByRole('heading', { level: 1 })).toHaveText("Couldn't load MagicTracking")
  await expect(tryAgain(page)).toBeVisible()
  await expect(page.getByText('Loading your team…')).toHaveCount(0)
}

for (const [how, fail] of Object.entries(FAILURES)) {
  for (const [chunk, address, title] of [
    ['DecksPage', `${TEAM}/decks?from=link#main`, 'Decks'],
    ['DecksPage', '/decks?from=link#main', 'Decks'],
    ['PrivacyPage', '/privacy?from=link#main', 'Privacy'],
  ] as const) {
    test(`${address} with its script ${how} offers Try again, which opens it`, async ({ page }) => {
      await signedIn(page)
      const { seen, allow } = await blockScript(page, chunk, fail)
      await page.goto(address)
      await expectFailureScreen(page)
      await expect(page).toHaveURL(address)
      expect(seen.documents).toBe(1)

      const reloaded = page.waitForEvent('load')
      await tryAgain(page).click()
      await reloaded
      await expectFailureScreen(page)
      expect(seen.documents).toBe(2)

      await allow()
      await tryAgain(page).click()
      await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
      const { pathname, search, hash } = new URL(page.url())
      expect(pathname).toBe(title === 'Decks' ? `${TEAM}/decks` : '/privacy')
      expect(search + hash).toBe('?from=link#main')
    })
  }
}

for (const [how, fail] of Object.entries(FAILURES)) {
  test(`Try again on an old address that finds the team, with the script ${how}, never ends on the spinner`, async ({
    page,
  }) => {
    const address = '/decks?from=link#main'
    await signedIn(page)
    const noTeams = (route: Route) => route.fulfill({ status: 500, json: {} })
    await page.route('**/api/v1/teams', noTeams)
    await page.goto(address)
    await expectFailureScreen(page)

    await page.unroute('**/api/v1/teams', noTeams)
    let answer!: () => void
    const answered = new Promise<void>((resolve) => (answer = resolve))
    const { seen, allow } = await blockScript(page, 'DecksPage', async (route) => {
      await answered
      await fail(route)
    })
    const asked = page.waitForRequest('**/assets/DecksPage-*.js')
    await tryAgain(page).click()
    await asked
    await expect(page.getByText('Loading your team…')).toBeVisible()
    answer()
    await expectFailureScreen(page)
    await expect(page.getByRole('alert')).toHaveCount(1)
    await expect(page).toHaveURL(address)
    expect(seen.documents).toBe(0)

    const reloaded = page.waitForEvent('load')
    await tryAgain(page).click()
    await reloaded
    await expectFailureScreen(page)
    expect(seen.documents).toBe(1)

    await allow()
    await tryAgain(page).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Decks' })).toBeVisible()
    await expect(page).toHaveURL(`${TEAM}/decks?from=link#main`)
  })
}

test('a page already open keeps its address when the next page has its script refused', async ({
  page,
}) => {
  await signedInLogger(page)
  await blockScript(page, 'DecksPage', FAILURES.refused)
  const failed = page.waitForEvent('console', (message) =>
    /dynamically imported module|importing a module/i.test(message.text()),
  )
  await page.getByRole('link', { name: 'Decks', exact: true }).click()
  await failed
  await expect(page).toHaveURL(TEAM)
  await expect(page.getByRole('heading', { level: 1, name: 'Log a match' })).toBeVisible()
})

test('Try again opens the page when a newer release has renamed its script', async ({ page }) => {
  await blockScript(page, 'PrivacyPage', FAILURES.refused)
  await page.goto('/privacy')
  await expectFailureScreen(page)

  await page.route('**/assets/index-*.js', async (route) => {
    const response = await route.fetch()
    const body = (await response.text()).replaceAll(/PrivacyPage-(?=[\w-]+\.js)/g, 'RenamedPage-')
    await route.fulfill({ response, body })
  })
  await page.route('**/assets/RenamedPage-*.js', async (route) => {
    const response = await route.fetch({
      url: route.request().url().replace('RenamedPage-', 'PrivacyPage-'),
    })
    await route.fulfill({ response })
  })
  await tryAgain(page).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible()
})

for (const [how, fail] of Object.entries(FAILURES)) {
  test(`an invite survives "Skip to content" and its script ${how}, and its token stays private`, async ({
    page,
  }) => {
    const sent: Request[] = []
    const logged: string[] = []
    page.on('request', (request) => sent.push(request))
    page.on('console', (message) => logged.push(message.text()))
    page.on('pageerror', (error) => logged.push(String(error)))
    await page.route('**/api/v1/invites/preview', (route) =>
      route.fulfill({ json: { status: 'valid', teamName: 'Team Thursday' } }),
    )
    await page.route('**/api/v1/teams', (route) =>
      route.fulfill({
        status: 401,
        json: { error: { code: 'unauthenticated', message: 'x', requestId: 'r' } },
      }),
    )
    let answer!: () => void
    const answered = new Promise<void>((resolve) => (answer = resolve))
    const { allow } = await blockScript(page, 'JoinPage', async (route) => {
      await answered
      await fail(route)
    })
    const asked = page.waitForRequest('**/assets/JoinPage-*.js')
    await page.goto(`/join#${TOKEN}`, { waitUntil: 'commit' })
    await asked
    await expect(page.getByText('Loading your team…')).toBeVisible()
    const skip = page.getByRole('link', { name: 'Skip to content' })
    await skip.focus()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/#main$/)

    answer()
    await expectFailureScreen(page)
    await expect(skip).toHaveCount(0)
    await allow()
    const preview = page.waitForRequest('**/api/v1/invites/preview')
    await tryAgain(page).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Join Team Thursday' })).toBeVisible()
    expect((await preview).postDataJSON()).toEqual({ token: TOKEN })
    expect(page.url()).not.toContain(TOKEN)
    expect(logged.join()).not.toContain(TOKEN)
    for (const request of sent) {
      expect(request.url()).not.toContain(TOKEN)
      expect((await request.allHeaders())['referer'] ?? '').not.toContain(TOKEN)
    }
  })
}

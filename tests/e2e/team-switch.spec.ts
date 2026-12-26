import { expect, test, type Page } from './fixtures'
import { CATALOG, E2E_TEAM_ID, ENERGY, ME, PHOENIX, endpointPath } from './logger-stub'
import { buildBootstrap } from '../builders/bootstrap'
import { buildTeam, buildTeams } from '../builders/teams'

// Two teams the player belongs to; each sees only its own deck (MULTI_TEAM §8).
const TEAM_B = '00000000-0000-4000-8000-00000000e2e1'
const teams = {
  [E2E_TEAM_ID]: { name: 'Team Thursday', deck: ENERGY },
  [TEAM_B]: { name: 'Friday Testing', deck: PHOENIX },
}
const bootstrapFor = (teamId: keyof typeof teams) =>
  buildBootstrap({
    viewer: ME,
    team: { name: teams[teamId].name },
    formats: [
      { key: 'modern', label: 'Modern' },
      { key: 'pioneer', label: 'Pioneer' },
    ],
    decks: [teams[teamId].deck],
    rememberedDeckId: teams[teamId].deck.id,
    archetypes: [...CATALOG.modern, ...CATALOG.pioneer],
  })

/** Answers both teams' calls; team B's bootstrap waits until `releaseB`, and again after `holdB`. */
async function twoTeams(page: Page) {
  let releaseB!: (status?: number) => void
  let bReady!: Promise<number>
  const holdB = () => {
    bReady = new Promise((resolve) => (releaseB = (status = 200) => resolve(status)))
  }
  holdB()
  await page.route('**/api/v1/**', async (route) => {
    const { pathname } = new URL(route.request().url())
    const path = endpointPath(pathname)
    if (path === '/teams') {
      return route.fulfill({
        json: buildTeams({
          teams: Object.entries(teams).map(([teamId, t]) =>
            buildTeam({ teamId, name: t.name, displayName: ME.displayName }),
          ),
        }),
      })
    }
    if (pathname === `/api/v1/teams/${E2E_TEAM_ID}/bootstrap`) {
      return route.fulfill({ json: bootstrapFor(E2E_TEAM_ID) })
    }
    if (pathname === `/api/v1/teams/${TEAM_B}/bootstrap`) {
      const status = await bReady
      if (status === 200) return route.fulfill({ json: bootstrapFor(TEAM_B) })
      const error = { code: 'internal', message: 'x', requestId: 'e2e' }
      return route.fulfill({ status, json: { error } })
    }
    return route.fallback()
  })
  return { holdB, releaseB: (status?: number) => releaseB(status) }
}

/** A client-side route change, as back/forward or the switcher (#456) make: no page load. */
const switchTo = (page: Page, path: string) =>
  // A string, since e2e specs compile without the DOM types.
  page.evaluate(
    `history.pushState(history.state, '', ${JSON.stringify(path)});
     dispatchEvent(new PopStateEvent('popstate', { state: history.state }))`,
  )

test("team A's data never renders under team B's URL", async ({ page }) => {
  const { releaseB } = await twoTeams(page)
  await page.goto('/')
  await expect(page).toHaveURL(`/t/${E2E_TEAM_ID}`)
  await expect(page.locator('#deck-value')).toContainText(ENERGY.name)

  await switchTo(page, `/t/${TEAM_B}`)
  // While team B loads, nothing of team A stays on screen.
  await expect(page.getByRole('status')).toContainText('Loading your team')
  await expect(page.getByText(ENERGY.name)).toHaveCount(0)

  releaseB()
  await expect(page.locator('#deck-value')).toContainText(PHOENIX.name)
  await expect(page.getByText(ENERGY.name)).toHaveCount(0)
  await expect(page.getByText('Team Thursday')).toHaveCount(0)
})

async function switchTeam(page: Page, isMobile: boolean, from: string, to: string) {
  if (isMobile) await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('button', { name: `Current team ${from}` }).click()
  await page.getByRole('dialog').getByRole('link', { name: to }).click()
}

for (const status of [200, 500]) {
  test(`Back twice past a slow team keeps the address of the page on screen (${status})`, async ({
    page,
    isMobile,
  }) => {
    const { holdB, releaseB } = await twoTeams(page)
    const deck = page.locator('#deck-value')
    await page.goto(`/t/${E2E_TEAM_ID}`)
    await switchTeam(page, isMobile, 'Team Thursday', 'Friday Testing')
    releaseB()
    await expect(deck).toContainText(PHOENIX.name)
    await switchTeam(page, isMobile, 'Friday Testing', 'Team Thursday')
    await expect(deck).toContainText(ENERGY.name)

    holdB()
    const slowAnswer = page.waitForResponse(`**/api/v1/teams/${TEAM_B}/bootstrap`)
    await page.evaluate('history.back()')
    await expect(page).toHaveURL(`/t/${TEAM_B}`)
    await expect(page.getByRole('status')).toContainText('Loading your team')
    await page.evaluate('history.back()')
    await expect(deck).toContainText(ENERGY.name)
    releaseB(status)
    await (await slowAnswer).finished()
    // The wrong address arrived a moment after the answer, so give it the time to.
    await page.waitForTimeout(300)
    await expect(page).toHaveURL(`/t/${E2E_TEAM_ID}`)
    await page.reload()
    await expect(deck).toContainText(ENERGY.name)
  })
}

test('Back past a slow team to a page that fails to download puts the address back in one move', async ({
  page,
  isMobile,
}) => {
  const { holdB, releaseB } = await twoTeams(page)
  const deck = page.locator('#deck-value')
  await page.goto(`/t/${E2E_TEAM_ID}/nope`)
  await page.getByRole('main').getByRole('link').first().click()
  await expect(deck).toContainText(ENERGY.name)
  await switchTeam(page, isMobile, 'Team Thursday', 'Friday Testing')
  releaseB()
  await expect(deck).toContainText(PHOENIX.name)
  await switchTeam(page, isMobile, 'Friday Testing', 'Team Thursday')
  await expect(deck).toContainText(ENERGY.name)
  await page.reload() // the first page's code is no longer in memory
  await expect(deck).toContainText(ENERGY.name)

  holdB()
  await page.route('**/assets/NotFoundPage*', (route) => route.abort())
  await page.evaluate(`window.moves = 0; addEventListener('popstate', () => moves++)`)
  await page.evaluate('history.back()')
  await expect(page).toHaveURL(`/t/${TEAM_B}`)
  await page.evaluate('history.go(-2)')
  await expect(page).toHaveURL(`/t/${E2E_TEAM_ID}`)
  await page.waitForTimeout(300) // a second move back would follow the first
  await expect(page).toHaveURL(`/t/${E2E_TEAM_ID}`)
  // Two moves would make vue-router open the page on screen again, asking its leave prompt.
  expect(await page.evaluate('moves')).toBe(3)
})

import { expect, test, type Page } from './fixtures'
import { CATALOG, E2E_TEAM_ID, ENERGY, ME, PHOENIX, endpointPath, gameButton } from './logger-stub'
import { buildBootstrap } from '../builders/bootstrap'
import { buildMatch, buildMatchList } from '../builders/matches'
import { buildMatchups, buildSummary } from '../builders/reports'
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
    if (path === '/matches') return route.fulfill({ json: buildMatchList() })
    if (path === '/reports/summary') return route.fulfill({ json: buildSummary() })
    if (path === '/reports/matchups') return route.fulfill({ json: buildMatchups() })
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

/** Entries the app never opened: Safari would answer a page it has loaded before from memory. */
async function addEntries(page: Page, ...addresses: string[]) {
  await page.evaluate(
    `${JSON.stringify(addresses)}.forEach((current) =>
      history.pushState({ current, position: history.state.position + 1 }, '', current))`,
  )
  await page.reload()
}

test('Back past a slow team to a page that fails to download puts the address back in one move', async ({
  page,
}) => {
  await twoTeams(page)
  const home = `/t/${E2E_TEAM_ID}`
  const deck = page.locator('#deck-value')
  await page.goto(home)
  await expect(deck).toContainText(ENERGY.name)
  await addEntries(page, `${home}/nope`, `/t/${TEAM_B}`, home)
  await expect(deck).toContainText(ENERGY.name)

  await page.route('**/assets/NotFoundPage*', (route) => route.abort())
  await page.evaluate(`window.moves = 0; addEventListener('popstate', () => moves++)`)
  await page.evaluate('history.back()')
  await expect(page).toHaveURL(`/t/${TEAM_B}`)
  const failed = page.waitForEvent('requestfailed')
  await page.evaluate('history.back()')
  await failed
  await expect(page).toHaveURL(home)
  await page.waitForTimeout(300) // a second move back would follow the first
  await expect(page).toHaveURL(home)
  // Two moves would make vue-router open the page on screen again, asking its leave prompt.
  expect(await page.evaluate('moves')).toBe(3)
})

test("a slow team left with Back never fills the first team's page while the next one downloads or after it fails", async ({
  page,
}) => {
  const { releaseB } = await twoTeams(page)
  const home = `/t/${E2E_TEAM_ID}`
  const deck = page.locator('#deck-value')
  await page.goto(home)
  await expect(deck).toContainText(ENERGY.name)
  await addEntries(page, `${home}/results`, `/t/${TEAM_B}`, home)
  await expect(deck).toContainText(ENERGY.name)

  let failDownload!: () => void
  const held = new Promise<void>((resolve) => (failDownload = resolve))
  await page.route('**/assets/ResultsPage*.js', async (route) => {
    await held
    await route.abort()
  })
  const slowTeam = page.waitForRequest(`**/api/v1/teams/${TEAM_B}/bootstrap`)
  await page.evaluate('history.back()')
  await slowTeam
  const download = page.waitForRequest('**/assets/ResultsPage*.js')
  await page.evaluate('history.back()')
  await download
  const answered = page.waitForResponse(`**/api/v1/teams/${TEAM_B}/bootstrap`)
  releaseB()
  await (await answered).finished()
  await page.waitForTimeout(300) // the other team's deck arrived a moment after the answer
  await expect(page.getByText(PHOENIX.name)).toHaveCount(0)

  failDownload()
  await expect(deck).toContainText(ENERGY.name)
  await expect(page).toHaveURL(home)
})

test('Back twice from an unsaved match names the page it opened, not the team it asked about', async ({
  page,
}) => {
  await twoTeams(page)
  const heading = page.getByRole('heading', { level: 1, name: 'Privacy' })
  await page.goto('/privacy')
  await expect(heading).toBeVisible()
  await addEntries(page, `/t/${TEAM_B}`, `/t/${E2E_TEAM_ID}`)
  await page.getByRole('button', { name: 'Mark as Unknown' }).click()
  await page.evaluate('history.back()')
  await expect(page.getByRole('alertdialog', { name: 'Discard this match?' })).toBeVisible()
  page.once('dialog', (dialog) => dialog.accept())
  await page.evaluate('history.back()')
  await expect(heading).toBeVisible()
  await page.waitForTimeout(300) // the wrong address arrived a moment after the page
  await expect(page).toHaveURL('/privacy')
})

for (const [answer, path] of [
  ['Discard', `/t/${TEAM_B}/results`],
  ['Keep logging', `/t/${E2E_TEAM_ID}`],
] as const) {
  test(`Back after keeping an unsaved match names the right page: ${answer}`, async ({ page }) => {
    const { releaseB } = await twoTeams(page)
    releaseB()
    const home = `/t/${E2E_TEAM_ID}`
    await page.goto('/privacy')
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible()
    await addEntries(page, `/t/${TEAM_B}/results`, home)
    await page.getByRole('button', { name: 'Mark as Unknown' }).click()
    const sheet = page.getByRole('alertdialog', { name: 'Discard this match?' })
    await page.evaluate('history.back()')
    await expect(sheet).toBeVisible()
    const refused = page.waitForEvent('dialog').then((dialog) => dialog.dismiss())
    await page.evaluate('history.back()')
    await refused
    await expect(page).toHaveURL(home)
    await expect(sheet).toBeHidden()
    await expect(page.getByText('Unknown archetype')).toBeVisible()
    await expect(page.locator('#main :focus')).toBeInViewport()

    await page.evaluate('history.back()')
    await page.waitForTimeout(300) // the wrong address arrived a moment after the question
    await expect(page).toHaveURL(`/t/${TEAM_B}/results`)
    await sheet.getByRole('button', { name: answer }).click()
    await expect(sheet).toBeHidden()
    await page.waitForTimeout(300)
    await expect(page).toHaveURL(path)
    await expect(page.getByRole('heading', { level: 1, name: 'Results' })).toBeVisible({
      visible: answer === 'Discard',
    })
  })
}

const back = (page: Page) => page.evaluate('history.back()')
const discardSheet = (page: Page) => page.getByRole('alertdialog', { name: 'Discard this match?' })
async function refuseToLeave(page: Page) {
  const refused = page.waitForEvent('dialog').then((dialog) => dialog.dismiss())
  await back(page)
  await refused
}
const waysToStay: { way: string; otherTeam: boolean; stay: (page: Page) => Promise<unknown> }[] = [
  {
    way: 'Keep logging',
    otherTeam: true,
    stay: (page) => page.getByRole('button', { name: 'Keep logging' }).click(),
  },
  { way: 'Esc', otherTeam: true, stay: (page) => page.keyboard.press('Escape') },
  { way: 'the leave prompt over the sheet', otherTeam: true, stay: refuseToLeave },
  { way: 'the leave prompt alone', otherTeam: false, stay: refuseToLeave },
]
for (const { way, otherTeam, stay } of waysToStay) {
  test(`Staying with an unsaved match keeps focus in the page: ${way}`, async ({ page }) => {
    await twoTeams(page)
    await page.goto('/privacy')
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible()
    await addEntries(page, ...(otherTeam ? [`/t/${TEAM_B}`] : []), `/t/${E2E_TEAM_ID}`)
    const win = gameButton(page, 'Win')
    await win.click()
    const askAndStay = async () => {
      if (otherTeam) {
        await back(page)
        await expect(discardSheet(page)).toBeVisible()
      }
      await stay(page)
      await expect(discardSheet(page)).toHaveCount(0)
      await expect(page).toHaveURL(`/t/${E2E_TEAM_ID}`)
    }

    // Safari on a phone focuses nothing on a tap; blur() gives every browser that start.
    await page.evaluate('document.activeElement.blur(); scrollTo(0, 120)')
    const scrolled = await page.evaluate('scrollY')
    await askAndStay()
    await expect(page.locator('#main:focus, #main :focus')).toBeInViewport()
    expect(await page.evaluate('scrollY')).toBe(scrolled)

    await win.focus()
    await askAndStay()
    await expect(win).toBeFocused()
  })
}

test('Forward to the team an unsaved match is still asking about names the page it opens', async ({
  page,
}) => {
  const { releaseB } = await twoTeams(page)
  releaseB()
  const home = `/t/${E2E_TEAM_ID}`
  const results = `/t/${TEAM_B}/results`
  await page.goto(home)
  await addEntries(page, results, home)
  await page.getByRole('button', { name: 'Mark as Unknown' }).click()
  const sheet = page.getByRole('alertdialog', { name: 'Discard this match?' })
  await page.evaluate('history.back()')
  await expect(sheet).toBeVisible()
  await page.evaluate('history.back()')
  await expect(page).toHaveURL(home)
  await expect(sheet).toBeHidden()
  await page.evaluate('history.forward()')
  await page.waitForTimeout(300) // the wrong address arrived a moment after the question
  await expect(page).toHaveURL(results)
  await sheet.getByRole('button', { name: 'Discard' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Results' })).toBeVisible()
  await page.waitForTimeout(300)
  await expect(page).toHaveURL(results)
})

test('Back twice past a page whose download then fails names the page it opened', async ({
  page,
}) => {
  await twoTeams(page)
  const home = `/t/${E2E_TEAM_ID}`
  const deck = page.locator('#deck-value')
  await page.goto(home)
  await expect(deck).toContainText(ENERGY.name)
  await addEntries(page, '/privacy', `${home}/nope`)
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible()

  let failDownload!: () => void
  const held = new Promise<void>((resolve) => (failDownload = resolve))
  await page.route('**/assets/PrivacyPage*.js', async (route) => {
    await held
    await route.abort()
  })
  const asked = page.waitForRequest('**/assets/PrivacyPage*.js')
  await page.evaluate('history.back()')
  await asked
  await page.evaluate('history.back()')
  await expect(deck).toContainText(ENERGY.name)
  const failed = page.waitForEvent('requestfailed')
  failDownload()
  await failed
  await page.waitForTimeout(300) // the wrong address arrived a moment after the failure
  await expect(page).toHaveURL(home)
})

for (const saves of [false, true]) {
  test(`tapping "Log" while a save holds a Back to another team drops the switch (${saves ? 'saved' : 'failed'})`, async ({
    page,
    isMobile,
  }) => {
    const { releaseB } = await twoTeams(page)
    releaseB()
    let answerSave!: () => void
    const held = new Promise<void>((resolve) => (answerSave = resolve))
    await page.route(`**/api/v1/teams/${E2E_TEAM_ID}/matches`, async (route) => {
      await held
      return saves
        ? route.fulfill({ status: 201, json: buildMatch() })
        : route.fulfill({
            status: 503,
            json: { error: { code: 'unavailable', message: 'x', requestId: 'e2e' } },
          })
    })
    const home = `/t/${E2E_TEAM_ID}`
    const deck = page.locator('#deck-value')
    const sheet = page.getByRole('alertdialog', { name: 'Discard this match?' })
    await page.goto(home)
    await expect(deck).toContainText(ENERGY.name)
    await addEntries(page, `/t/${TEAM_B}`, home)
    await page.getByRole('button', { name: 'Mark as Unknown' }).click()
    await gameButton(page, 'Win').click()
    const saving = page.waitForRequest(`**/api/v1/teams/${E2E_TEAM_ID}/matches`)
    await page.getByRole('button', { name: /^Save/ }).click()
    await saving
    await page.evaluate('history.back()')
    await expect(page).toHaveURL(`/t/${TEAM_B}`)
    await page.getByRole('link', { name: 'Log', exact: true }).click()
    await expect(page).toHaveURL(home)
    answerSave()

    await expect(page.getByText(saves ? /^Saved/ : "Couldn't save the match")).toBeVisible()
    await page.waitForTimeout(300) // the question arrived a moment after the message
    await expect(sheet).toBeHidden()
    await expect(page).toHaveURL(home)
    await expect(deck).toContainText(ENERGY.name)
    await expect(page.getByText('Unknown archetype', { exact: true })).toBeVisible({
      visible: !saves,
    })
    if (saves) return

    await switchTeam(page, isMobile, 'Team Thursday', 'Friday Testing')
    await sheet.getByRole('button', { name: 'Discard and switch' }).click()
    await expect(deck).toContainText(PHOENIX.name)
    await expect(page).toHaveURL(`/t/${TEAM_B}`)
    await expect(sheet).toBeHidden()
  })
}

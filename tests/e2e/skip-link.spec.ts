import { buildSeason, buildSeasonList } from '../builders/seasons'
import { expect, test, type Page } from './fixtures'
import { E2E_TEAM_ID, endpointPath, signedInLogger } from './logger-stub'

const PRIVACY = '/privacy'
const SEASONS = `/t/${E2E_TEAM_ID}/seasons`
const MAIN = `${SEASONS}#main`

/** On Seasons, opened from Privacy, after "Skip to content" added its own history entry. */
async function skipOnSeasons(page: Page, presses = 1) {
  await signedInLogger(page, 'admin', { seasons: true })
  await page.route('**/api/v1/**', (route) =>
    endpointPath(new URL(route.request().url()).pathname) === '/seasons'
      ? route.fulfill({
          json: buildSeasonList({ timeZone: 'America/Vancouver', seasons: [buildSeason()] }),
        })
      : route.fallback(),
  )
  await page.goto(PRIVACY)
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible()
  await page.goto(SEASONS)
  await expect(page.getByRole('heading', { level: 1, name: 'Seasons' })).toBeVisible()
  for (let press = 0; press < presses; press++) {
    await page.getByRole('link', { name: 'Skip to content' }).focus()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(MAIN)
  }
  await expect(page.locator('#main')).toBeFocused()
}

for (const presses of [1, 2]) {
  test(`a refused Back from the "Skip to content" entry keeps the address (pressed ${presses}x)`, async ({
    page,
  }) => {
    await skipOnSeasons(page, presses)
    await page.getByRole('button', { name: 'New season' }).click()
    const sheet = page.getByRole('dialog')
    await sheet.getByRole('textbox').first().fill('Winter')
    // The second time shows that the first undo left nothing behind.
    for (let back = 0; back < 2; back++) {
      await page.evaluate('history.back()')
      await page.waitForTimeout(300) // the wrong address arrived a moment after the refusal
      await expect(sheet).toBeVisible()
      await expect(page).toHaveURL(MAIN)
    }
  })
}

test('Back from the "Skip to content" entry, replaced by a click whose page fails to download, keeps the address', async ({
  page,
}) => {
  // The router would finish with Back between two listeners of a real event. So this one, added before
  // the router's, passes the event on from a script and clicks before that script ends.
  await page.addInitScript(`addEventListener('popstate', (event) => {
    if (!window.clickNext || !event.isTrusted) return
    window.clickNext = false
    event.stopImmediatePropagation()
    dispatchEvent(new PopStateEvent('popstate', { state: event.state }))
    document.querySelector('a[href$="/decks"]').click()
  })`)
  await skipOnSeasons(page)
  await page.route('**/assets/DecksPage*.js', (route) => route.abort())
  const failed = page.waitForEvent('requestfailed')
  await page.evaluate('window.clickNext = true; history.back()')
  await failed
  await page.waitForTimeout(300)
  await expect(page.getByRole('heading', { level: 1, name: 'Seasons' })).toBeVisible()
  await expect(page).toHaveURL(MAIN)
})

test('"Skip to content", then Back and Forward, opens each entry in turn', async ({ page }) => {
  await skipOnSeasons(page, 2)
  for (const [move, url] of [
    ['back', SEASONS],
    ['forward', MAIN],
    ['back', SEASONS],
    ['back', PRIVACY],
  ] as const) {
    await page.evaluate(`history.${move}()`)
    await expect(page).toHaveURL(url)
  }
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible()
})

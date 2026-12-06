import { test } from '@playwright/test'
import { gameButton, opponentBox, options, signedInLogger } from './logger-stub'

for (const kind of ['network', 'server'] as const) {
  for (const w of [390, 1280]) {
    test(`shot ${kind} ${w}`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: w === 390 ? 844 : 800 })
      await signedInLogger(page)
      await page.route('**/api/v1/matches', (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        if (kind === 'network') return route.abort('connectionreset')
        return route.fulfill({
          status: 500,
          json: { error: { code: 'internal', message: 'boom', requestId: 'r' } },
        })
      })
      await opponentBox(page).click()
      await options(page)
        .first()
        .click()
        .catch(() => {})
      await page
        .getByRole('button', { name: /unknown/i })
        .first()
        .click()
        .catch(() => {})
      await gameButton(page, 'Win').click()
      await page.getByRole('button', { name: /^(Save match|Try again)$/ }).click()
      await page.getByRole('alert').waitFor()
      console.log(kind, w, JSON.stringify(await page.getByRole('alert').innerText()))
      await page.screenshot({ path: `.shots/logger-fail-${kind}-${w}.png`, fullPage: false })
    })
  }
}

import { expect, test, type Page } from './fixtures'
import { chosenOpponent, gameButton, opponentBox, signedInLogger } from './logger-stub'

// #589: leaving the field used to remove the no-match line, so everything below it moved out from
// under the pointer and the first press did nothing. Only a real layout shows this.

const noMatch = (page: Page) => page.getByText('No Modern archetype matches “Zzz”.')
const unknownButton = (page: Page) =>
  page.getByRole('button', { name: "Don't know? Mark as Unknown" })

test.beforeEach(async ({ page }) => {
  await signedInLogger(page)
  await opponentBox(page).fill('Zzz')
  await expect(noMatch(page)).toBeVisible()
})

test('one click marks the opponent Unknown after a name with no match', async ({ page }) => {
  await unknownButton(page).click()
  await expect(chosenOpponent(page)).toContainText('Unknown archetype')
})

// The floating "Create …" option grows with the name and must never cover the button.
const LONG_NAME = 'Mono-Green Devotion Ramp Combo'
for (const [name, width] of [
  [LONG_NAME, undefined],
  [LONG_NAME, 320],
  ['Zzz', 320],
] as const) {
  test(`one click marks Unknown after "${name}" at ${width ?? 'the usual'} width`, async ({
    page,
  }) => {
    if (width) await page.setViewportSize({ width, height: 568 })
    await opponentBox(page).fill(name)
    await expect(page.getByText(`No Modern archetype matches “${name}”.`)).toBeVisible()
    await unknownButton(page).click({ timeout: 5000 })
    await expect(chosenOpponent(page)).toContainText('Unknown archetype')
  })
}

test('the first click on a result counts after a name with no match', async ({ page }) => {
  await gameButton(page, 'Win').click()
  await expect(page.getByRole('group', { name: 'Add game 2 result' })).toBeVisible()
})

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true })
  test('one tap marks the opponent Unknown after a name with no match', async ({ page }) => {
    await unknownButton(page).tap()
    await expect(chosenOpponent(page)).toContainText('Unknown archetype')
  })
})

test('Tab closes the list and Enter marks the opponent Unknown', async ({ page }) => {
  await opponentBox(page).press('Tab')
  await expect(unknownButton(page)).toBeFocused()
  await expect(opponentBox(page)).toHaveAttribute('aria-expanded', 'false')
  await page.keyboard.press('Enter')
  await expect(chosenOpponent(page)).toContainText('Unknown archetype')
})

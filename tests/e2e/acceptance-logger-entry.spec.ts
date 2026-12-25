import { expect, test, type Locator, type Page } from './fixtures'
import {
  archetype,
  CATALOG,
  chosenOpponent,
  deckButton,
  ENERGY,
  gameButton,
  opponentBox,
  options,
  PHOENIX,
  savedMessage,
  signedInLogger,
} from './logger-stub'

// M9 acceptance, logger entry flow (PRODUCT_DESIGN §10 bullets 1–4, 8, 15).

test('a member lands on the logger with the remembered deck already selected', async ({ page }) => {
  await signedInLogger(page)
  await expect(deckButton(page)).toHaveAccessibleName(/My Energy.*Modern/)
})

const DETAIL_FIELDS = ['platform', 'playContext', 'playDraw']

for (const matchDetails of [false, true]) {
  test(`a routine entry with the remembered deck saves with taps only (opponent, results, Save) and no note, match details ${matchDetails ? 'on' : 'off'}`, async ({
    page,
  }) => {
    // No fill/type/keyboard in this test: existing selections need no typing (§10 bullet 2).
    const { sent } = await signedInLogger(page, 'member', { matchDetails })
    await expect(page.getByRole('button', { name: 'Add details (optional)' })).toHaveCount(
      matchDetails ? 1 : 0,
    )
    await opponentBox(page).click()
    await options(page).filter({ hasText: 'Amulet Titan' }).click()
    await gameButton(page, 'Win').click()
    await gameButton(page, 'Loss').click()
    await gameButton(page, 'Win').click()
    await page.getByRole('button', { name: 'Save match' }).click()

    await expect(savedMessage(page)).toBeVisible()
    expect(sent.matches).toHaveLength(1)
    expect(sent.matches[0]).toMatchObject({
      deckId: ENERGY.id,
      opponent: { kind: 'known', archetypeId: CATALOG.modern[1]!.id },
      result: { mode: 'games', games: ['W', 'L', 'W'] },
    })
    for (const field of ['note', ...DETAIL_FIELDS])
      expect(sent.matches[0]).not.toHaveProperty(field)
    await expect(deckButton(page)).toHaveAccessibleName(/My Energy/) // the deck stays for the next
  })
}

test('match details open on a first match with nothing chosen', async ({ page }) => {
  await signedInLogger(page, 'member', { matchDetails: true })
  await page.getByRole('button', { name: 'Add details (optional)' }).click()
  for (const group of ['Platform', 'Play context', 'Play or draw (game 1)']) {
    await expect(
      page.getByRole('radiogroup', { name: group }).getByRole('radio', { checked: true }),
    ).toHaveText('Not set')
  }
})

test('choosing a deck limits opponent suggestions to its format', async ({ page }) => {
  const { sent } = await signedInLogger(page)
  await opponentBox(page).click()
  await expect(options(page)).toHaveText(['Boros Energy', 'Amulet Titan'])
  await page.keyboard.press('Escape')

  await deckButton(page).click()
  await page
    .getByRole('dialog', { name: 'Choose your deck' })
    .getByRole('option', { name: /^Phoenix/ })
    .click()
  await expect(deckButton(page)).toHaveAccessibleName(/Phoenix.*Pioneer/)
  await opponentBox(page).click()
  await expect(options(page)).toHaveText(['Rakdos Midrange', 'Izzet Phoenix'])
  await expect.poll(() => sent.preferences).toEqual([{ lastDeckId: PHOENIX.id }])
})

test('Unknown saves as the opponent without picking an archetype', async ({ page }) => {
  const { sent } = await signedInLogger(page)
  await page.getByRole('button', { name: "Don't know? Mark as Unknown" }).click()
  await gameButton(page, 'Loss').click()
  await gameButton(page, 'Loss').click()
  await page.getByRole('button', { name: 'Save match' }).click()

  await expect(savedMessage(page)).toBeVisible()
  expect(sent.matches[0]).toMatchObject({
    deckId: ENERGY.id,
    opponent: { kind: 'unknown' },
    result: { mode: 'games', games: ['L', 'L'] },
  })
})

test('creating a missing archetype inline keeps the deck and results, then saves with it', async ({
  page,
}) => {
  const { sent } = await signedInLogger(page)
  await gameButton(page, 'Win').click()
  await gameButton(page, 'Win').click()
  await opponentBox(page).fill('Goryo Reanimator')
  await options(page).filter({ hasText: 'Create “Goryo Reanimator”' }).click()

  await expect(chosenOpponent(page)).toContainText('Goryo Reanimator')
  expect(sent.archetypes).toEqual([{ format: 'modern', displayName: 'Goryo Reanimator' }])
  await expect(page.getByRole('list', { name: 'Games entered' }).getByRole('listitem')).toHaveCount(
    2,
  )
  await expect(deckButton(page)).toHaveAccessibleName(/My Energy/)
  await page.getByRole('button', { name: 'Save match' }).click()

  await expect(savedMessage(page)).toBeVisible()
  expect(sent.matches[0]).toMatchObject({
    deckId: ENERGY.id,
    opponent: { kind: 'known', archetypeId: archetype(9, 'modern', '').id },
    result: { mode: 'games', games: ['W', 'W'] },
  })
})

test('notes start collapsed, and the P0 logger has no season, platform, context, play/draw or date control', async ({
  page,
}) => {
  await signedInLogger(page)
  await expect(page.getByRole('button', { name: 'Add note (optional)' })).toHaveAttribute(
    'aria-expanded',
    'false',
  )
  await expect(page.getByRole('textbox', { name: 'Note' })).toHaveCount(0)

  const form = page.getByRole('form', { name: 'Log a match' })
  await expect(form.getByRole('button', { name: 'Save match' })).toBeVisible() // a real scope
  for (const name of [
    /season/i,
    /platform/i,
    /context/i,
    /play\/draw|on the (play|draw)/i,
    /\bdate\b/i,
  ]) {
    await expect(form.getByLabel(name)).toHaveCount(0)
    for (const role of ['button', 'combobox', 'textbox', 'radio', 'checkbox', 'option'] as const) {
      await expect(form.getByRole(role, { name })).toHaveCount(0)
    }
  }
})

/** Presses Tab until `target` has focus, the way a keyboard user would reach it. Returns the presses. */
async function tabTo(page: Page, target: Locator) {
  for (let presses = 0; presses < 40; presses++) {
    if (await target.evaluate((el) => el.matches(':focus')).catch(() => false)) return presses
    await page.keyboard.press('Tab')
  }
  await expect(target).toBeFocused()
  return 40
}

// FRONTEND_ARCHITECTURE §9 asks for this on desktop; it runs on the phone project too.
test('the routine entry also completes with the keyboard only, and match details add one Tab past the closed section', async ({
  page,
}) => {
  const routine = async (matchDetails: boolean) => {
    const { sent } = await signedInLogger(page, 'member', { matchDetails })
    const tabs = [await tabTo(page, opponentBox(page))]
    await page.keyboard.press('ArrowDown')
    await expect(options(page).first()).toBeVisible()
    await page.keyboard.press('ArrowDown') // to Amulet Titan
    await page.keyboard.press('Enter')
    await expect(chosenOpponent(page)).toContainText('Amulet Titan')

    tabs.push(await tabTo(page, gameButton(page, 'Win')))
    await page.keyboard.press('Enter')
    tabs.push(await tabTo(page, gameButton(page, 'Win')))
    await page.keyboard.press('Space')
    tabs.push(await tabTo(page, page.getByRole('button', { name: 'Save match' })))
    await page.keyboard.press('Enter')

    await expect(savedMessage(page)).toBeVisible()
    expect(sent.matches[0]).toMatchObject({
      deckId: ENERGY.id,
      opponent: { kind: 'known', archetypeId: CATALOG.modern[1]!.id },
      result: { mode: 'games', games: ['W', 'W'] },
    })
    for (const field of DETAIL_FIELDS) expect(sent.matches[0]).not.toHaveProperty(field)
    return tabs
  }
  const [toOpponent, toResult, toNextGame, toSave] = await routine(false)
  expect(await routine(true)).toEqual([toOpponent, toResult, toNextGame, toSave! + 1])
})

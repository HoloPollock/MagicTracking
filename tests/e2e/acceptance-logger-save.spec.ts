import { buildMatch } from '../builders/matches'
import { expect, test, type Page } from './fixtures'
import {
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

// M9 acceptance, saving and result entry (PRODUCT_DESIGN §10: save, failed save, result modes,
// draw confirmation, drawn games, the two-win stop, and short completed scores).

type Result = 'Win' | 'Loss' | 'Draw'
async function pickOpponent(page: Page) {
  await opponentBox(page).click()
  await options(page).filter({ hasText: 'Amulet Titan' }).click()
}
async function enterGames(page: Page, ...results: Result[]) {
  for (const result of results) await gameButton(page, result).click()
}
const saveButton = (page: Page) => page.getByRole('button', { name: /^(Save match|Try again)$/ })
const gamesEntered = (page: Page) =>
  page.getByRole('list', { name: 'Games entered' }).getByRole('listitem')
const AMULET = { kind: 'known', archetypeId: CATALOG.modern[1]!.id }

test('a save clears the match, keeps the deck, and confirms success', async ({ page }) => {
  const { sent } = await signedInLogger(page)
  // Not the remembered deck, so keeping it can't be a reset to the remembered one.
  await deckButton(page).click()
  await page
    .getByRole('dialog', { name: 'Choose your deck' })
    .getByRole('option', { name: /^Phoenix/ })
    .click()
  await opponentBox(page).click()
  await options(page).filter({ hasText: 'Rakdos Midrange' }).click()
  await enterGames(page, 'Win', 'Win')
  await page.getByRole('button', { name: 'Add note (optional)' }).click()
  await page.getByRole('textbox', { name: 'Note' }).fill('Sided in Blood Moon')
  await saveButton(page).click()

  await expect(savedMessage(page)).toBeVisible()
  expect(sent.matches[0]).toMatchObject({
    deckId: PHOENIX.id,
    opponent: { kind: 'known', archetypeId: CATALOG.pioneer[0]!.id },
    result: { mode: 'games', games: ['W', 'W'] },
    note: 'Sided in Blood Moon',
  })
  await expect(opponentBox(page)).toHaveValue('')
  await expect(chosenOpponent(page)).toHaveCount(0)
  await expect(gamesEntered(page)).toHaveCount(0)
  await expect(deckButton(page)).toHaveAccessibleName(/Phoenix.*Pioneer/)
  const note = page.getByRole('textbox', { name: 'Note' })
  if (!(await note.isVisible())) await page.getByRole('button', { name: /note/i }).click()
  await expect(note).toHaveValue('')
})

test('a save succeeds when a newer server adds a field to the response (#631)', async ({
  page,
}) => {
  await signedInLogger(page)
  await page.route('**/api/v1/teams/*/matches', (route) =>
    route.fulfill({ status: 201, json: { ...buildMatch(), addedLater: 'arena' } }),
  )
  await pickOpponent(page)
  await enterGames(page, 'Win', 'Win')
  await saveButton(page).click()
  await expect(savedMessage(page)).toBeVisible()
  await expect(gamesEntered(page)).toHaveCount(0)
})

for (const failure of ['server', 'abort'] as const) {
  test(`a failed save (${failure === 'server' ? '503' : 'network'}) keeps the entry, and the retry reuses its idempotency key`, async ({
    page,
  }) => {
    const { sent, next } = await signedInLogger(page)
    await pickOpponent(page)
    await enterGames(page, 'Win', 'Loss', 'Win')
    await page.getByRole('button', { name: 'Add note (optional)' }).click()
    await page.getByRole('textbox', { name: 'Note' }).fill('Close game 3')
    next.matchFailure = failure
    await saveButton(page).click()

    await expect(page.getByRole('alert')).toContainText("Couldn't save the match")
    await expect(savedMessage(page)).toHaveCount(0)
    await expect(chosenOpponent(page)).toContainText('Amulet Titan')
    await expect(gamesEntered(page)).toHaveText([/^Game 1: Win/, /^Game 2: Loss/, /^Game 3: Win/])
    await expect(page.getByRole('textbox', { name: 'Note' })).toHaveValue('Close game 3')
    await expect(deckButton(page)).toHaveAccessibleName(/My Energy/)

    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(savedMessage(page)).toBeVisible()
    expect(sent.matches).toHaveLength(2)
    const [first, retry] = sent.matches
    expect(retry).toEqual(first) // the same body, idempotency key included
    expect(first).toMatchObject({ idempotencyKey: expect.any(String) })
  })
}

test('a save that finds the sign-in ended goes to sign-in without a leave prompt', async ({
  page,
}) => {
  await signedInLogger(page)
  await page.route('**/api/v1/teams/*/matches', (route) =>
    route.fulfill({
      status: 401,
      json: { error: { code: 'unauthenticated', message: 'x', requestId: 'r' } },
    }),
  )
  const prompts: string[] = []
  page.on('dialog', (dialog) => {
    prompts.push(dialog.message())
    return dialog.dismiss()
  })
  await pickOpponent(page)
  await enterGames(page, 'Win', 'Win')
  const { pathname } = new URL(page.url())
  await saveButton(page).click()
  await expect(page.getByRole('button', { name: /Continue with/ }).first()).toBeVisible()
  expect(new URL(page.url()).searchParams.get('next')).toBe(pathname)
  expect(prompts).toEqual([])
})

test('ordered games save in order, and match-only saves with no games', async ({ page }) => {
  const { sent } = await signedInLogger(page)
  await pickOpponent(page)
  await enterGames(page, 'Win', 'Loss', 'Win')
  await saveButton(page).click()
  await expect(savedMessage(page)).toBeVisible()
  expect(sent.matches[0]).toMatchObject({ result: { mode: 'games', games: ['W', 'L', 'W'] } })

  await expect(opponentBox(page)).toHaveValue('') // the form has reset
  await pickOpponent(page)
  await page.getByRole('radio', { name: 'Match only' }).click()
  await page
    .getByRole('radiogroup', { name: 'Match result' })
    .getByRole('radio', { name: 'Win' })
    .click()
  await saveButton(page).click()
  await expect.poll(() => sent.matches.length).toBe(2)
  expect(sent.matches[1]).toMatchObject({ deckId: ENERGY.id, opponent: AMULET })
  expect(sent.matches[1]!.result).toEqual({ mode: 'match_only', outcome: 'W' })
})

test('tied game wins need the draw confirmed before anything is sent', async ({ page }) => {
  const { sent } = await signedInLogger(page)
  await pickOpponent(page)
  await enterGames(page, 'Win', 'Loss')
  const prompt = page.getByRole('group', { name: 'Game wins are tied 1–1' })
  await saveButton(page).click()
  await expect(prompt).toBeVisible()
  await expect(page.getByRole('alert')).toBeVisible() // the refused Save explains itself
  expect(sent.matches).toEqual([])

  await prompt.getByRole('checkbox', { name: 'Yes, the match ended in a draw' }).check()
  await saveButton(page).click()
  await expect(savedMessage(page)).toBeVisible()
  expect(sent.matches).toHaveLength(1)
  expect(sent.matches[0]).toMatchObject({
    result: { mode: 'games', games: ['W', 'L'], drawConfirmed: true },
  })
})

test('a drawn game lets the sequence run past three games', async ({ page }) => {
  const { sent } = await signedInLogger(page)
  await pickOpponent(page)
  await enterGames(page, 'Draw', 'Win', 'Loss', 'Win')
  await expect(gamesEntered(page)).toHaveCount(4)
  await saveButton(page).click()
  await expect(savedMessage(page)).toBeVisible()
  expect(sent.matches[0]).toMatchObject({ result: { games: ['D', 'W', 'L', 'W'] } })
})

for (const games of [
  ['Win', 'Win'],
  ['Loss', 'Draw', 'Loss'],
] as Result[][]) {
  test(`no game can be added after two game wins (${games.join(', ')})`, async ({ page }) => {
    const { sent } = await signedInLogger(page)
    await pickOpponent(page)
    await enterGames(page, ...games)
    const add = page.getByRole('group', { name: /^Add game( \d+)? result$/ })
    for (const result of ['Win', 'Loss', 'Draw'] as const) {
      await expect(add.getByRole('button', { name: result })).toBeDisabled()
    }
    await saveButton(page).click()
    await expect(savedMessage(page)).toBeVisible()
    expect(sent.matches[0]).toMatchObject({
      result: { games: games.map((g) => g[0]) },
    })
  })
}

test('a 1–0 score saves without a draw prompt', async ({ page }) => {
  const { sent } = await signedInLogger(page)
  await pickOpponent(page)
  await enterGames(page, 'Win')
  await saveButton(page).click()
  await expect(savedMessage(page)).toBeVisible()
  expect(sent.matches[0]).toMatchObject({ result: { mode: 'games', games: ['W'] } })
  expect(sent.matches[0]!.result).not.toHaveProperty('drawConfirmed', true)
})

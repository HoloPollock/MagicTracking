import {
  createDeckRequestSchema,
  listDecksResponseSchema,
  type TeamDeck,
} from '../../shared/contracts/decks'
import { expect, test } from './fixtures'
import { ENERGY, endpointPath, options, signedInLogger } from './logger-stub'

// A create the server saves but never answers must not become two decks (#568).
test('a deck that saved without an answer is not created twice', async ({ page }) => {
  await signedInLogger(page)
  const mine = (over: Partial<TeamDeck> = {}): TeamDeck => ({
    ...ENERGY,
    owner: { ...ENERGY.owner, formerMember: false },
    matchCount: 0,
    ...over,
  })
  const decks = [mine()]
  let creates = 0
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request()
    if (endpointPath(new URL(request.url()).pathname) !== '/decks') return route.fallback()
    if (request.method() === 'GET') {
      return route.fulfill({ json: listDecksResponseSchema.parse({ decks }) })
    }
    creates++
    const { name } = createDeckRequestSchema.parse(request.postDataJSON())
    decks.push(mine({ id: 'd9000000-0000-4000-8000-000000000001', name }))
    // Saved, and never answered: the page's own 15-second limit has to end the wait.
  })

  await page.goto('/decks?new=1')
  const sheet = page.getByRole('dialog', { name: 'New deck' })
  await sheet.getByLabel('Deck name').fill('Friday Energy')
  await sheet.getByRole('radio', { name: 'Modern' }).click()
  await sheet.getByRole('combobox').fill('boros')
  await options(page).filter({ hasText: 'Boros Energy' }).first().click()
  await sheet.getByRole('button', { name: 'Create deck' }).click()
  await expect(sheet.getByRole('button', { name: 'Saving…' })).toBeVisible()

  const retry = sheet.getByRole('button', { name: 'Try again' })
  await expect(retry).toBeVisible({ timeout: 20_000 })
  await expect(sheet.getByText("Couldn't save the deck")).toBeVisible()
  await expect(sheet.getByLabel('Deck name')).toHaveValue('Friday Energy')

  await retry.click()
  await expect(
    sheet.getByText('You already have a deck called “Friday Energy”. Choose another name.'),
  ).toBeVisible()
  await expect(sheet.getByLabel('Deck name')).toBeFocused()
  expect(creates).toBe(1)
})

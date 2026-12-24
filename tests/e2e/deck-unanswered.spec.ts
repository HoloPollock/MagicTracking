import type { Page } from '@playwright/test'
import {
  createDeckRequestSchema,
  deckSchema,
  listDecksResponseSchema,
  type Deck,
  type TeamDeck,
} from '../../shared/contracts/decks'
import { expect, test } from './fixtures'
import { ENERGY, endpointPath, options, signedInLogger } from './logger-stub'

const mine = (over: Partial<TeamDeck> = {}): TeamDeck => ({
  ...ENERGY,
  owner: { ...ENERGY.owner, formerMember: false },
  matchCount: 0,
  ...over,
})

async function fillNewDeck(page: Page) {
  await page.goto('/decks?new=1')
  const sheet = page.getByRole('dialog', { name: 'New deck' })
  await sheet.getByLabel('Deck name').fill('Friday Energy')
  await sheet.getByRole('radio', { name: 'Modern' }).click()
  await sheet.getByRole('combobox').fill('boros')
  await options(page).filter({ hasText: 'Boros Energy' }).first().click()
  return sheet
}

// A create the server saves but never answers must not become two decks (#568).
test('a deck that saved without an answer is not created twice', async ({ page }) => {
  await signedInLogger(page)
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

  const sheet = await fillNewDeck(page)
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

// The first create saves only after the retry has looked at the list (#576).
test('a deck that saves late is still made once when tried again', async ({ page }) => {
  await signedInLogger(page)
  const decks = [mine()]
  /** The server's idempotency records: the deck each key made. */
  const made = new Map<string, Deck>()
  const create = (body: unknown) => {
    const { name, idempotencyKey = crypto.randomUUID() } = createDeckRequestSchema.parse(body)
    let deck = made.get(idempotencyKey)
    if (!deck) {
      deck = { ...ENERGY, id: `d9000000-0000-4000-8000-00000000000${made.size + 1}`, name }
      made.set(idempotencyKey, deck)
      decks.push(mine({ id: deck.id, name }))
    }
    return deck
  }
  let first: unknown
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request()
    if (endpointPath(new URL(request.url()).pathname) !== '/decks') return route.fallback()
    if (request.method() === 'GET') {
      return route.fulfill({ json: listDecksResponseSchema.parse({ decks }) })
    }
    if (!first) {
      first = request.postDataJSON()
      return route.abort()
    }
    create(first) // the late save
    const json = deckSchema.parse(create(request.postDataJSON()))
    return route.fulfill({ status: 201, json })
  })

  const sheet = await fillNewDeck(page)
  await sheet.getByRole('button', { name: 'Create deck' }).click()
  await sheet.getByRole('button', { name: 'Try again' }).click()
  await expect(sheet).toBeHidden()
  await expect(page.getByText('Deck created: Friday Energy')).toBeVisible()
  await expect(page.getByRole('link', { name: /^Friday Energy .*Edit$/ })).toHaveCount(1)
})

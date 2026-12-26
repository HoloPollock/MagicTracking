import { deckSchema, listDecksResponseSchema } from '../../shared/contracts/decks'
import { expect, test } from './fixtures'
import { ENERGY, fillNewDeck, signedInLogger } from './logger-stub'

test('adding the first deck moves focus to New deck, even when the answer comes at once (#693)', async ({
  page,
}) => {
  await signedInLogger(page)
  const deck = deckSchema.parse({ ...ENERGY, name: 'Friday Energy' })
  const { decks } = listDecksResponseSchema.parse({
    decks: [{ ...deck, owner: { ...deck.owner, formerMember: false }, matchCount: 0 }],
  })
  // Answered inside the page: Safari only loses focus when no frame is drawn before the sheet
  // closes, and a routed answer is sometimes slow enough to hide that.
  await page.addInitScript(`{
    const send = window.fetch
    let decks = []
    window.fetch = async (url, options) => {
      if (!String(url).endsWith('/decks')) return send(url, options)
      if (options.method !== 'POST') return Response.json({ decks })
      decks = ${JSON.stringify(decks)}
      return Response.json(${JSON.stringify(deck)}, { status: 201 })
    }
  }`)

  const sheet = await fillNewDeck(page)
  await expect(page.getByText('Add a deck to start logging')).toBeVisible()
  await sheet.getByRole('button', { name: 'Create deck' }).click()

  await expect(sheet).toBeHidden()
  await expect(page.getByText('Deck created: Friday Energy')).toBeVisible()
  await expect(page.getByText('Add a deck to start logging')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'New deck' })).toBeFocused()
})

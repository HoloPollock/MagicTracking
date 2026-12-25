import { listDecksResponseSchema } from '../../shared/contracts/decks'
import { expect, test, type Locator, type Page } from './fixtures'
import { ENERGY, opponentBox, signedInLogger } from './logger-stub'
import { buildMatchList } from '../builders/matches'
import { buildMatchups, buildSummary } from '../builders/reports'

// Deployments send a CSP that blocks the style one test injects; the local server and CI don't.
test.use({ bypassCSP: true })

const font = (el: Locator) =>
  el.evaluate((node) => {
    const { fontFamily, fontSize } = node.ownerDocument.defaultView!.getComputedStyle(node)
    return { family: fontFamily, px: parseFloat(fontSize) }
  })

test('text fields and lists use the page font, big enough that iOS does not zoom (#741)', async ({
  page,
}) => {
  await signedInLogger(page)
  await page.route('**/api/v1/**/reports/summary*', (r) => r.fulfill({ json: buildSummary() }))
  await page.route('**/api/v1/**/reports/matchups*', (r) =>
    r.fulfill({
      json: buildMatchups({
        groupBy: new URL(r.request().url()).searchParams.get('groupBy') as 'deck',
      }),
    }),
  )
  await page.route('**/api/v1/**/decks*', (r) => r.fulfill({ json: { decks: [] } }))
  await page.route('**/api/v1/**/matches?*', (r) => r.fulfill({ json: buildMatchList() }))
  await page.goto('/')
  const { family } = await font(page.locator('body'))
  const field = await font(opponentBox(page))
  expect(field.family).toBe(family)
  expect(field.px).toBeGreaterThanOrEqual(16)

  await page.getByRole('link', { name: 'Results' }).click()
  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  const list = await font(page.getByRole('dialog', { name: 'Filters' }).locator('select').first())
  expect(list.family).toBe(family)
  expect(list.px).toBeGreaterThanOrEqual(16)
})

/** Opens Decks with enough decks that its search field shows. */
async function deckSearch(page: Page) {
  await signedInLogger(page)
  const decks = Array.from({ length: 11 }, (_, i) => ({
    ...ENERGY,
    id: `d1000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    owner: { ...ENERGY.owner, formerMember: false },
    matchCount: 0,
  }))
  await page.route('**/api/v1/**/decks*', (r) =>
    r.fulfill({ json: listDecksResponseSchema.parse({ decks }) }),
  )
  await page.goto('/decks')
  return page.getByRole('searchbox', { name: 'Search decks' })
}

test('an empty deck search leaves its whole width to the hint (#741)', async ({ page }) => {
  const search = await deckSearch(page)
  await search.evaluate((el) => el.setAttribute('placeholder', 'Search decks '.repeat(20)))
  const hint = await search.screenshot()
  await page.addStyleTag({
    content: 'input::-webkit-search-cancel-button { display: none !important }',
  })
  expect((await search.screenshot()).equals(hint)).toBe(true)
})

test('the clear button empties a deck search that has text (#741)', async ({ page }) => {
  const search = await deckSearch(page)
  await search.fill('energy')
  const { width, height } = (await search.boundingBox())!
  await search.click({ position: { x: width - 20, y: height / 2 } })
  await expect(search).toHaveValue('')
})

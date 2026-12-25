import { expect, test, type Locator } from './fixtures'
import { opponentBox, signedInLogger } from './logger-stub'
import { buildMatchList } from '../builders/matches'
import { buildMatchups, buildSummary } from '../builders/reports'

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

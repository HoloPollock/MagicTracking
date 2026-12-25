import { INVITE_TOKEN_MAX } from '../../shared/contracts/access'
import { listDecksResponseSchema } from '../../shared/contracts/decks'
import { expect, test, type Locator, type Page } from './fixtures'
import { createInviteResponseSchema, inviteListResponseSchema } from '../../shared/contracts/team'
import { ENERGY, ME, opponentBox, signedInLogger } from './logger-stub'
import { buildMatchList } from '../builders/matches'
import { buildMatchups, buildSummary } from '../builders/reports'

// Deployments send a CSP that blocks the style one test injects; the local server and CI don't.
test.use({ bypassCSP: true })

const font = (el: Locator) =>
  el.evaluate((node) => {
    const { fontFamily, fontSize } = node.ownerDocument.defaultView!.getComputedStyle(node)
    return { family: fontFamily, px: parseFloat(fontSize) }
  })

/** Answers what Results loads. */
async function stubResults(page: Page) {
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
}

test('text fields and lists use the page font, big enough that iOS does not zoom (#741)', async ({
  page,
}) => {
  await signedInLogger(page)
  await stubResults(page)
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

/** The hint reads `text`, and the field has room for all of it at each width. */
async function expectHintFits(page: Page, field: Locator, text: string) {
  await expect(field).toHaveAttribute('placeholder', text)
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 })
    const { room, needed } = await field.evaluate((el, hint) => {
      const css = el.ownerDocument.defaultView!.getComputedStyle(el)
      const edges = [
        css.paddingLeft,
        css.paddingRight,
        css.borderLeftWidth,
        css.borderRightWidth,
      ].reduce((sum, edge) => sum + parseFloat(edge), 0)
      const canvas = el.ownerDocument.createElement('canvas').getContext('2d')!
      canvas.font = `${css.fontSize} ${css.fontFamily}`
      return {
        room: el.getBoundingClientRect().width - edges,
        needed: canvas.measureText(hint).width,
      }
    }, text)
    expect(needed, `the whole hint shows at ${width}px`).toBeLessThanOrEqual(room)
  }
}

test('the deck search hint shows in full on the narrowest phones (#763)', async ({ page }) => {
  await expectHintFits(page, await deckSearch(page), 'Deck, archetype, player')
})

test('the opposing archetype hint shows in full on the narrowest phones (#763)', async ({
  page,
}) => {
  await signedInLogger(page)
  await stubResults(page)
  await page.goto('/results')
  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  const field = page
    .getByRole('dialog', { name: 'Filters' })
    .getByRole('combobox', { name: 'Opposing archetype', exact: true })
  await expectHintFits(page, field, 'All, including Unknown')
})

test('the invite link is 16px monospace, and a long one is cut with "…" at 320px (#763)', async ({
  page,
}) => {
  await signedInLogger(page, 'admin')
  await page.route('**/api/v1/**/invites', (r) =>
    r.fulfill({
      json:
        r.request().method() === 'POST'
          ? createInviteResponseSchema.parse({
              id: 'f1000000-0000-4000-8000-000000000001',
              creator: ME,
              status: 'active',
              expiresAt: null,
              createdAt: '2026-12-05T20:00:00.000Z',
              revokedAt: null,
              token: 'x'.repeat(INVITE_TOKEN_MAX),
            })
          : inviteListResponseSchema.parse({ invites: [] }),
    }),
  )
  await page.setViewportSize({ width: 320, height: 844 })
  await page.goto('/team')
  await page.getByRole('button', { name: 'Create invite link' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Create link' }).click()
  const link = page.getByRole('textbox', { name: /^Invite link/ })
  const { family, px } = await font(link)
  expect(family).toMatch(/monospace/)
  expect(px).toBe(16)
  expect((await link.boundingBox())!.height).toBe(48)
  await expect(link).toHaveCSS('text-overflow', 'ellipsis')
  expect(await link.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
  for (const box of [page.locator('html'), page.getByRole('dialog')]) {
    expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  }
})

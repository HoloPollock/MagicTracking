import type { Locator, Page } from '@playwright/test'
import {
  ARCHETYPE_NAME_MAX,
  createArchetypeResponseSchema,
} from '../../shared/contracts/archetypes'
import { listDecksResponseSchema } from '../../shared/contracts/decks'
import { matchupsResponseSchema, summaryResponseSchema } from '../../shared/contracts/reports'
import { summarizeRecord } from '../../shared/domain/record-summary'
import { expect, test } from './fixtures'
import {
  archetype,
  chosenOpponent,
  endpointPath,
  gameButton,
  opponentBox,
  options,
  savedMessage,
  signedInLogger,
} from './logger-stub'

// #598: names with no space to wrap at widened the page, and the floating "Create …" option
// covered "Mark as Unknown". Only a real layout shows either.

const FORTY = 'x'.repeat(40)
const LONGEST = 'W'.repeat(ARCHETYPE_NAME_MAX) // the widest letter
const noMatch = (page: Page, name: string) => page.getByText(`archetype matches “${name}”.`)
const unknownButton = (page: Page) =>
  page.getByRole('button', { name: "Don't know? Mark as Unknown" })

/** What scrolls sideways (the page, an open sheet, or the suggestions), and what sticks out of it. */
const sideways = (page: Page) =>
  page.locator('html, dialog[open], [role="listbox"]').evaluateAll((els) =>
    els
      .filter((el) => el.scrollWidth > el.clientWidth)
      .map((el) => {
        const edge = el.getBoundingClientRect().left + el.clientLeft + el.clientWidth
        const past = [...el.querySelectorAll('*')]
          .filter((child) => child.getBoundingClientRect().right > edge + 0.5)
          .map((child) => `${child.tagName}.${child.getAttribute('class')}`)
        return `${el.tagName} ${el.scrollWidth} > ${el.clientWidth}: ${past.join(', ')}`
      }),
  )

for (const width of [320, 390, 1280]) {
  for (const name of [FORTY, LONGEST]) {
    test(`logger: a ${name.length}-character name never scrolls sideways at ${width}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 })
      await signedInLogger(page)
      await opponentBox(page).fill(name)
      await expect(options(page)).toHaveCount(1)
      expect(await sideways(page)).toEqual([])

      await opponentBox(page).press('Tab')
      await expect(options(page)).toHaveCount(0)
      await expect(noMatch(page, name)).toBeVisible()
      expect(await sideways(page)).toEqual([])

      await opponentBox(page).click()
      await options(page).click()
      await expect(chosenOpponent(page)).toContainText(name)
      expect(await sideways(page)).toEqual([])

      await gameButton(page, 'Win').click()
      await gameButton(page, 'Win').click()
      await page.getByRole('button', { name: 'Save match' }).click()
      await expect(savedMessage(page)).toBeVisible()
      expect(await sideways(page)).toEqual([])
    })
  }
}

for (const width of [320, 390]) {
  for (const name of ['Zzz', 'Mono-Green Devotion Ramp Combo', FORTY, LONGEST]) {
    test(`logger: the list stays clear of Mark as Unknown at ${width} for "${name}"`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 568 })
      await signedInLogger(page)
      await opponentBox(page).fill(name)
      await expect(options(page)).toHaveCount(1)
      const top = async (el: Locator) => (await el.boundingBox())!.y
      const list = (await page.getByRole('listbox').boundingBox())!
      const button = await top(unknownButton(page))
      expect(button).toBeGreaterThanOrEqual(list.y + list.height)

      // Leaving the field moves nothing, so the first press lands (#589).
      const fromInput = button - (await top(opponentBox(page)))
      await opponentBox(page).press('Tab')
      await expect(options(page)).toHaveCount(0)
      const now = (await top(unknownButton(page))) - (await top(opponentBox(page)))
      expect(now).toBeCloseTo(fromInput, 0)
    })
  }
}

test('deck sheet and results filters: the longest name never scrolls sideways at 320', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await signedInLogger(page)
  await page.route('**/api/v1/**', (route) => {
    const { pathname, searchParams } = new URL(route.request().url())
    const path = endpointPath(pathname)
    if (path === '/archetypes' && route.request().method() === 'POST') {
      // Already there, so the deck sheet's note repeats the name.
      const existing = { archetype: archetype(9, 'modern', LONGEST), created: false }
      return route.fulfill({ json: createArchetypeResponseSchema.parse(existing) })
    }
    if (path === '/decks') {
      return route.fulfill({ json: listDecksResponseSchema.parse({ decks: [] }) })
    }
    if (path === '/reports/summary') {
      const none = summarizeRecord({ wins: 0, losses: 0, draws: 0 })
      return route.fulfill({
        json: summaryResponseSchema.parse({ ...none, excludedTeammateGames: 0 }),
      })
    }
    if (path === '/reports/matchups') {
      const groupBy = searchParams.get('groupBy')
      return route.fulfill({
        json: matchupsResponseSchema.parse({ groupBy, rows: [], excludedTeammateGames: 0 }),
      })
    }
    if (path === '/matches') return route.fulfill({ json: { items: [], nextCursor: null } })
    return route.fallback()
  })

  await page.goto('/decks?new=1')
  const deck = page.getByRole('dialog', { name: 'New deck' })
  await deck.getByRole('radio', { name: 'Modern' }).click()
  await deck.getByRole('combobox').fill(LONGEST)
  await expect(options(page)).toHaveCount(1)
  expect(await sideways(page)).toEqual([])
  await deck.getByRole('combobox').press('Tab')
  await expect(noMatch(page, LONGEST)).toBeVisible()
  expect(await sideways(page)).toEqual([])
  await deck.getByRole('combobox').click()
  await options(page).click()
  await expect(deck.getByText('already exists in Modern')).toBeVisible()
  expect(await sideways(page)).toEqual([])

  await page.goto('/results')
  await page.getByRole('button', { name: /^Filters/ }).click()
  const filters = page.getByRole('dialog', { name: 'Filters' })
  await expect(filters).toBeVisible()
  expect(await sideways(page), 'before a name is typed').toEqual([])
  for (const field of ['Own archetype', 'Opposing archetype']) {
    await filters.getByRole('combobox', { name: field }).fill(LONGEST)
    await expect(noMatch(page, LONGEST).last()).toBeVisible()
    expect(await sideways(page)).toEqual([])
  }
})

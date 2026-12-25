import type { Locator, Page } from '@playwright/test'
import {
  adminArchetypeCatalogResponseSchema,
  ARCHETYPE_MERGE_TARGET_ALIAS,
  ARCHETYPE_NAME_MAX,
  createArchetypeResponseSchema,
} from '../../shared/contracts/archetypes'
import { TEAM_NAME_MAX } from '../../shared/contracts/common'
import { type Deck, DECK_NAME_MAX, listDecksResponseSchema } from '../../shared/contracts/decks'
import { errorBodySchema } from '../../shared/contracts/errors'
import type { MatchupGroup } from '../../shared/contracts/reports'
import { expect, test } from './fixtures'
import {
  archetype,
  chosenOpponent,
  deckButton,
  E2E_TEAM_ID,
  endpointPath,
  ENERGY,
  gameButton,
  opponentBox,
  options,
  savedMessage,
  signedInLogger,
  TEAMMATE,
} from './logger-stub'
import { buildBootstrap } from '../builders/bootstrap'
import { buildMatchList } from '../builders/matches'
import { buildMatchups, buildSummary } from '../builders/reports'
import { buildTeam, buildTeams } from '../builders/teams'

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

test('logger: on two teams, the saved message names the longest team name whole at 320 (#742)', async ({
  page,
}) => {
  const name = 'W'.repeat(TEAM_NAME_MAX)
  await page.setViewportSize({ width: 320, height: 844 })
  await signedInLogger(page)
  await page.route('**/api/v1/teams', (route) =>
    route.fulfill({
      json: buildTeams({ teams: [buildTeam(), buildTeam({ teamId: E2E_TEAM_ID, name })] }),
    }),
  )
  await page.route('**/api/v1/teams/*/bootstrap', (route) =>
    route.fulfill({
      json: buildBootstrap({ team: { name }, decks: [ENERGY], rememberedDeckId: ENERGY.id }),
    }),
  )
  await page.goto(`/t/${E2E_TEAM_ID}`)
  await unknownButton(page).click()
  await gameButton(page, 'Win').click()
  await gameButton(page, 'Win').click()
  await page.getByRole('button', { name: 'Save match' }).click()
  await expectUncut(page, page.getByText(`Saved to ${name}: Win 2–0 vs Unknown archetype`))
})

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
      return route.fulfill({
        json: buildSummary(),
      })
    }
    if (path === '/reports/matchups') {
      const groupBy = searchParams.get('groupBy') as MatchupGroup
      return route.fulfill({
        json: buildMatchups({ groupBy }),
      })
    }
    if (path === '/matches') return route.fulfill({ json: buildMatchList() })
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

// #608: the same names in a deck's own archetype, on the Decks page, and in the merge dialog.
const LONG_DECK = { ...ENERGY, archetype: { id: ENERGY.archetype.id, displayName: LONGEST } }

/** Nothing scrolls sideways, and all `count` elements of `text` show all of it (no "…"). */
async function expectUncut(page: Page, text: Locator, count = 1) {
  const shown = text.filter({ visible: true })
  await expect(shown).toHaveCount(count)
  expect(await sideways(page)).toEqual([])
  const cut = await shown.evaluateAll(
    (els) => els.filter((el) => el.scrollWidth > el.clientWidth + 1 && el.clientWidth).length,
  )
  expect(cut).toBe(0)
}
const expectWhole = (page: Page, name: string, count: number) =>
  expectUncut(page, page.getByText(name), count)

/** The Decks page with `deck` as `own` own decks, an archived (list open) and a teammate's deck. */
async function openDecks(page: Page, deck: Deck, own = 1) {
  await signedInLogger(page)
  const row = (n: number, more = {}) => ({
    ...deck,
    id: `d${n}000000-0000-4000-8000-000000000001`,
    owner: { ...ENERGY.owner, formerMember: false },
    matchCount: 12,
    ...more,
  })
  const decks = [
    ...Array.from({ length: own }, (_, i) =>
      row(1, { id: `d1000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}` }),
    ),
    row(2, { archivedAt: '2026-12-01T00:00:00.000Z' }),
    row(3, { owner: { ...TEAMMATE, formerMember: true } }),
  ]
  await page.route('**/decks', (route) =>
    endpointPath(new URL(route.request().url()).pathname) === '/decks' &&
    route.request().resourceType() !== 'document'
      ? route.fulfill({ json: listDecksResponseSchema.parse({ decks }) })
      : route.fallback(),
  )
  await page.goto('/decks')
  await page.getByRole('button', { name: /^Archived decks/ }).click()
}

for (const width of [320, 390, 1280]) {
  test(`logger: the deck button wraps its deck's long archetype at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await signedInLogger(page, 'member', {}, [LONG_DECK])
    await expectWhole(page, LONGEST, 1)
    await expect(deckButton(page).getByText('Change')).toBeInViewport({ ratio: 1 })
  })

  test(`Decks page: long archetypes wrap on every kind of deck at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await openDecks(page, LONG_DECK)
    await expectWhole(page, LONGEST, 3)
    await expect(page.getByText('Edit', { exact: true })).toBeInViewport({ ratio: 1 })
    const unarchive = page.getByRole('button', { name: /^Unarchive/ })
    await unarchive.scrollIntoViewIfNeeded()
    await expect(unarchive).toBeInViewport({ ratio: 1 })
  })

  test(`merge dialog: long source and target names wrap at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await signedInLogger(page, 'admin')
    const other = 'M'.repeat(ARCHETYPE_NAME_MAX)
    const names = [LONGEST, other, 'Boros Energy', 'Amulet Titan']
    await page.route('**/api/v1/**/archetypes?*', (route) => {
      const archetypes = names.map((displayName, n) => ({
        id: `00000000-0000-4000-8000-00000000000${n}`,
        format: 'modern',
        displayName,
        deckCount: n,
        matchCount: n,
        aliases: [],
      }))
      return route.fulfill({ json: adminArchetypeCatalogResponseSchema.parse({ archetypes }) })
    })
    // Refused with the message that names the target.
    await page.route('**/api/v1/**/merge', (route) => {
      const refused = { code: ARCHETYPE_MERGE_TARGET_ALIAS, message: 'x' }
      const error = {
        code: 'validation_failed',
        message: 'x',
        requestId: 'r',
        fieldErrors: { targetId: [refused] },
      }
      return route.fulfill({ status: 422, json: errorBodySchema.parse({ error }) })
    })
    await page.goto('/admin/archetypes')
    for (const [source, target] of [
      [LONGEST, 'Boros Energy'],
      ['Boros Energy', LONGEST],
      [LONGEST, other],
    ] as const) {
      await page.getByRole('button', { name: `Merge ${source} into another archetype` }).click()
      const dialog = page.getByRole('dialog', { name: `Merge “${source}”` })
      await dialog.getByRole('combobox').fill(target)
      await options(page).click()
      await expect(dialog.getByText('What happens')).toBeVisible()
      expect(await sideways(page), `${source} into ${target}`).toEqual([])
      await expect(dialog.getByRole('button', { name: 'Close' })).toHaveCSS('width', '44px')
      await dialog.getByRole('button', { name: 'Merge archetypes' }).click()
      await expect(dialog.getByText('is already merged into another')).toBeVisible()
      expect(await sideways(page), `${source} into ${target}, refused`).toEqual([])
      await dialog.getByRole('button', { name: 'Cancel' }).click()
    }
  })
}

// #616: a deck's own name is cut off with "…" instead, so it never pushes its action off the screen.
for (const width of [320, 390, 1280]) {
  for (const [kind, name] of [
    ['with spaces', 'Boros Energy '.repeat(DECK_NAME_MAX).slice(0, DECK_NAME_MAX)],
    ['without spaces', 'W'.repeat(DECK_NAME_MAX)],
  ] as const) {
    test(`Decks page: the longest deck name ${kind} is cut off at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 })
      await openDecks(page, { ...ENERGY, name })
      expect(await sideways(page)).toEqual([])
      const names = page.getByText(name, { exact: true })
      await expect(names).toHaveCount(3)
      for (const el of await names.all()) {
        await expect(el).toHaveCSS('text-overflow', 'ellipsis')
        expect(await el.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true)
      }
      for (const action of [
        page.getByText('Edit', { exact: true }),
        page.getByRole('button', { name: /^Unarchive/ }),
      ]) {
        await action.scrollIntoViewIfNeeded()
        await expect(action).toBeInViewport({ ratio: 1 })
      }
    })
  }
}

// #618: texts that repeat the search or a deck's name wrap a word with no spaces.
for (const width of [320, 390, 1280]) {
  const name = 'W'.repeat(DECK_NAME_MAX)
  const other = 'M'.repeat(DECK_NAME_MAX)
  /** Ten own decks and two others: the search shows with more than 10. */
  const openLongDecks = async (page: Page) => {
    await page.setViewportSize({ width, height: 844 })
    await openDecks(page, { ...ENERGY, name }, 10)
  }

  test(`Decks page: a long search that matches wraps at ${width}`, async ({ page }) => {
    await openLongDecks(page)
    await page.getByRole('searchbox', { name: 'Search decks' }).fill(name)
    // Only this line: the deck rows below it are cut off on purpose (#616).
    await expectUncut(page, page.getByText(`11 of 11 decks match “${name}”`))
  })

  test(`Decks page: a long search that matches nothing wraps at ${width}`, async ({ page }) => {
    await openLongDecks(page)
    await page.getByRole('searchbox', { name: 'Search decks' }).fill(other)
    await expect(page.getByText(`No decks match “${other}”`)).toBeVisible()
    await expectWhole(page, other, 2) // here and in "0 of 11 decks match"
  })

  test(`deck sheet: a long name wraps in the discard dialog at ${width}`, async ({ page }) => {
    await openLongDecks(page)
    await page.getByRole('link', { name: /Edit$/ }).first().click()
    await page.getByRole('textbox', { name: 'Deck name' }).fill('Renamed')
    await page.keyboard.press('Escape')
    const discard = page.getByRole('alertdialog', { name: 'Discard your changes?' })
    await expectUncut(page, discard.getByText(`Your changes to “${name}” haven't been saved.`))
  })

  test(`deck sheet: a long name wraps in the delete dialog at ${width}`, async ({ page }) => {
    await openLongDecks(page)
    await page.getByRole('link', { name: /Edit$/ }).first().click()
    await page.getByRole('button', { name: 'Delete deck' }).click()
    const title = page.getByRole('alertdialog').getByRole('heading', { name: `Delete “${name}”?` })
    await expectUncut(page, title)
  })
}

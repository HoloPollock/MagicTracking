import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  createArchetypeRequestSchema,
  createArchetypeResponseSchema,
} from '../../shared/contracts/archetypes'
import { bootstrapResponseSchema, preferencesRequestSchema } from '../../shared/contracts/bootstrap'
import { createMatchRequestSchema, matchSchema } from '../../shared/contracts/matches'

// M9 acceptance, logger entry flow (PRODUCT_DESIGN §10 bullets 1–4, 8, 15). The API is stubbed:
// previews have no real sign-in (docs/LEARNINGS.md), so these test the shipped app's client side.

const ME = { membershipId: '11111111-1111-4111-8111-111111111111', displayName: 'Sam' }
type Format = 'modern' | 'pioneer'
const archetype = (n: number, format: Format, displayName: string) => {
  const id = `a${n}000000-0000-4000-8000-000000000001`
  return { id, format, displayName, canonicalId: id }
}
const CATALOG = {
  modern: [archetype(1, 'modern', 'Boros Energy'), archetype(2, 'modern', 'Amulet Titan')],
  pioneer: [archetype(3, 'pioneer', 'Rakdos Midrange'), archetype(4, 'pioneer', 'Izzet Phoenix')],
}
const deck = (n: number, name: string, own: (typeof CATALOG)[Format][number]) => ({
  id: `d${n}000000-0000-4000-8000-000000000001`,
  name,
  format: own.format,
  archetype: { id: own.id, displayName: own.displayName },
  owner: ME,
  archivedAt: null,
  hasMatches: false,
  version: 1,
})
const ENERGY = deck(1, 'My Energy', CATALOG.modern[0]!)
const PHOENIX = deck(2, 'Phoenix', CATALOG.pioneer[1]!)

type Body = Record<string, unknown>
/** Stubs every API call a signed-in member's logger makes, and records what was sent. */
async function signedInLogger(page: Page) {
  const sent = { matches: [] as Body[], archetypes: [] as Body[], preferences: [] as Body[] }
  const catalog = { modern: [...CATALOG.modern], pioneer: [...CATALOG.pioneer] }
  await page.route('**/api/v1/**', (route) => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    const path = pathname.replace('/api/v1', '')
    const body = (request.postDataJSON() ?? {}) as Body
    if (path === '/bootstrap') {
      return route.fulfill({
        json: bootstrapResponseSchema.parse({
          viewer: { ...ME, role: 'member' },
          team: { name: 'Team Thursday' },
          capabilities: { canInvite: false, canManageMembers: false, canManageArchetypes: false },
          formats: [
            { key: 'modern', label: 'Modern' },
            { key: 'pioneer', label: 'Pioneer' },
            { key: 'standard', label: 'Standard' },
          ],
          decks: [PHOENIX, ENERGY], // the remembered deck is not the first one
          rememberedDeckId: ENERGY.id,
          archetypes: catalog.modern,
        }),
      })
    }
    if (path === '/archetypes' && request.method() === 'GET') {
      return route.fulfill({ json: { archetypes: catalog[searchParams.get('format') as Format] } })
    }
    if (path === '/archetypes') {
      createArchetypeRequestSchema.parse(body)
      sent.archetypes.push(body)
      const created = archetype(9, body.format as Format, String(body.displayName))
      catalog[created.format].push(created)
      return route.fulfill({
        status: 201,
        json: createArchetypeResponseSchema.parse({ archetype: created, created: true }),
      })
    }
    if (path === '/me/preferences') {
      sent.preferences.push(preferencesRequestSchema.parse(body))
      return route.fulfill({ status: 204 })
    }
    if (path === '/matches' && request.method() === 'POST') {
      // Strict: a client-sent player, team, format or time would fail here.
      createMatchRequestSchema.parse(body)
      sent.matches.push(body)
      const played = [ENERGY, PHOENIX].find((d) => d.id === body.deckId)!
      const opponent = body.opponent as { kind: 'known'; archetypeId: string } | { kind: 'unknown' }
      const games = (body.result as { games: ('W' | 'L' | 'D')[] }).games
      const opposing = Object.values(catalog)
        .flat()
        .find((a) => opponent.kind === 'known' && a.id === opponent.archetypeId)
      return route.fulfill({
        status: 201,
        json: matchSchema.parse({
          id: 'e1000000-0000-4000-8000-000000000001',
          reporter: ME,
          deck: { id: played.id, name: played.name },
          format: played.format,
          ownArchetype: played.archetype,
          opponent: opposing
            ? { kind: 'known', archetype: { id: opposing.id, displayName: opposing.displayName } }
            : { kind: 'unknown' },
          mode: 'games',
          games,
          outcome: games.filter((g) => g === 'W').length >= 2 ? 'W' : 'L',
          note: (body.note as string | undefined) ?? null,
          loggedAt: '2026-12-05T20:00:00.000Z',
          updatedAt: '2026-12-05T20:00:00.000Z',
          version: 1,
        }),
      })
    }
    return route.fulfill({
      status: 404,
      json: { error: { code: 'not_found', message: 'x', requestId: 'r' } },
    })
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Log a match' })).toBeVisible()
  return sent
}

const deckButton = (page: Page) => page.getByRole('button', { name: /^Your deck/ })
const opponentBox = (page: Page) => page.getByRole('combobox', { name: 'Opponent archetype' })
/** Once chosen, the opponent shows as a group with the archetype's name and a Clear button. */
const chosenOpponent = (page: Page) => page.getByRole('group', { name: 'Opponent archetype' })
const options = (page: Page) =>
  page.getByRole('listbox', { name: /archetypes$/ }).getByRole('option')
const gameButton = (page: Page, result: 'Win' | 'Loss' | 'Draw') =>
  page.getByRole('group', { name: /^Add game \d+ result$/ }).getByRole('button', { name: result })
/** Waits for the server-confirmed success message (the logger shows none before it). */
const savedMessage = (page: Page) => page.getByRole('link', { name: 'View match' })

test('a member lands on the logger with the remembered deck already selected', async ({ page }) => {
  await signedInLogger(page)
  await expect(deckButton(page)).toHaveAccessibleName(/My Energy.*Modern/)
})

test('a routine entry with the remembered deck saves with taps only (opponent, results, Save) and no note', async ({
  page,
}) => {
  // No fill/type/keyboard in this test: existing selections need no typing (§10 bullet 2).
  const sent = await signedInLogger(page)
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
  expect(sent.matches[0]).not.toHaveProperty('note')
  await expect(deckButton(page)).toHaveAccessibleName(/My Energy/) // the deck stays for the next
})

test('choosing a deck limits opponent suggestions to its format', async ({ page }) => {
  const sent = await signedInLogger(page)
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
  const sent = await signedInLogger(page)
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
  const sent = await signedInLogger(page)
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

/** Presses Tab until `target` has focus, the way a keyboard user would reach it. */
async function tabTo(page: Page, target: Locator) {
  for (let i = 0; i < 40; i++) {
    if (await target.evaluate((el) => el.matches(':focus')).catch(() => false)) return
    await page.keyboard.press('Tab')
  }
  await expect(target).toBeFocused()
}

// FRONTEND_ARCHITECTURE §9 asks for this on desktop; it runs on the phone project too.
test('the routine entry also completes with the keyboard only', async ({ page }) => {
  const sent = await signedInLogger(page)
  await tabTo(page, opponentBox(page))
  await page.keyboard.press('ArrowDown')
  await expect(options(page).first()).toBeVisible()
  await page.keyboard.press('ArrowDown') // to Amulet Titan
  await page.keyboard.press('Enter')
  await expect(chosenOpponent(page)).toContainText('Amulet Titan')

  await tabTo(page, gameButton(page, 'Win'))
  await page.keyboard.press('Enter')
  await tabTo(page, gameButton(page, 'Win'))
  await page.keyboard.press('Space')
  await tabTo(page, page.getByRole('button', { name: 'Save match' }))
  await page.keyboard.press('Enter')

  await expect(savedMessage(page)).toBeVisible()
  expect(sent.matches[0]).toMatchObject({
    deckId: ENERGY.id,
    opponent: { kind: 'known', archetypeId: CATALOG.modern[1]!.id },
    result: { mode: 'games', games: ['W', 'W'] },
  })
})

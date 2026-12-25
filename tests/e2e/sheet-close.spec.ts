import type { TeamDeck } from '../../shared/contracts/decks'
import type { MatchupGroup } from '../../shared/contracts/reports'
import { buildMatchList } from '../builders/matches'
import { buildMatchups, buildSummary } from '../builders/reports'
import { expect, test, type Page } from './fixtures'
import {
  deckButton,
  E2E_TEAM_ID,
  endpointPath,
  ENERGY,
  gameButton,
  signedInLogger,
} from './logger-stub'

// The sheets that moved onto the shared dialog helper (#662), with real keys and taps. Browsers let
// a page cancel Esc only once per user action, so the second key press closes a dialog natively.

const row: TeamDeck = {
  ...ENERGY,
  owner: { ...ENERGY.owner, formerMember: false },
  matchCount: 0,
}

/** Signs in with one deck and empty results. A deck write waits until `fail` is called. */
async function signedIn(page: Page) {
  await signedInLogger(page)
  let fail!: () => void
  const failed = new Promise<void>((resolve) => (fail = resolve))
  const writes: string[] = []
  await page.route('**/api/v1/**', async (route) => {
    const method = route.request().method()
    const { pathname, searchParams } = new URL(route.request().url())
    const path = endpointPath(pathname)
    if (path === `/decks/${ENERGY.id}`) {
      writes.push(method)
      await failed
      return route.fulfill({
        status: 500,
        json: { error: { code: 'internal', message: 'x', requestId: 'r' } },
      })
    }
    if (method !== 'GET') return route.fallback()
    if (path === '/decks') return route.fulfill({ json: { decks: [row] } })
    if (path === '/matches') return route.fulfill({ json: buildMatchList() })
    if (path === '/reports/summary') return route.fulfill({ json: buildSummary() })
    if (path === '/reports/matchups') {
      const groupBy = searchParams.get('groupBy') as MatchupGroup
      return route.fulfill({ json: buildMatchups({ groupBy }) })
    }
    return route.fallback()
  })
  return { fail, writes }
}
const escTwice = async (page: Page) => {
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
}

const sheets = [
  { name: 'Your teams', path: '/', opener: (page: Page) => page.locator('.team-switch:visible') },
  { name: 'Choose your deck', path: '/', opener: deckButton },
  {
    name: 'Which teammate did you play?',
    path: '/',
    opener: (page: Page) => page.getByRole('button', { name: /^Opponent was a teammate/ }),
  },
  {
    name: 'Filters',
    path: '/results',
    opener: (page: Page) => page.getByRole('button', { name: /^Filters/ }),
  },
]
for (const { name, path, opener } of sheets) {
  test(`${name}: Esc and a tap outside close it and return focus`, async ({ page, isMobile }) => {
    await signedIn(page)
    await page.goto(path)
    const more = page.getByRole('button', { name: 'More' })
    const inMenu = isMobile && name === 'Your teams'
    const back = inMenu ? more : opener(page)
    const open = async () => {
      if (inMenu) await more.click()
      await opener(page).click()
      await expect(page.getByRole('dialog', { name })).toBeVisible()
      // The first focus is inside the sheet, past its Close button.
      await expect(page.locator('dialog[open] :focus')).toBeVisible()
      await expect(page.locator('dialog[open] [aria-label="Close"]')).not.toBeFocused()
    }
    await open()
    await escTwice(page)
    await expect(page.locator('dialog[open]')).toHaveCount(0)
    await expect(back).toBeFocused()

    await open()
    if (isMobile) await page.touchscreen.tap(5, 5)
    else await page.mouse.click(1275, 5)
    await expect(page.locator('dialog[open]')).toHaveCount(0)
    await expect(back).toBeFocused()
  })
}

test.describe('deck sheet', () => {
  const editSheet = (page: Page) => page.getByRole('dialog', { name: 'Edit deck' })
  const discard = (page: Page) => page.getByRole('alertdialog', { name: 'Discard your changes?' })
  async function openDeck(page: Page) {
    const held = await signedIn(page)
    await page.goto(`/decks?edit=${ENERGY.id}`)
    await expect(editSheet(page).getByLabel('Deck name')).toBeFocused()
    return held
  }

  const ways: Record<string, (page: Page) => Promise<unknown>> = {
    Esc: (page) => page.keyboard.press('Escape'),
    Close: (page) => editSheet(page).getByRole('button', { name: 'Close' }).click(),
    'a tap outside': (page) => page.mouse.click(5, 5),
    Back: (page) => page.goBack(),
  }
  for (const [way, act] of Object.entries(ways)) {
    test(`${way} asks before discarding, and Keep editing loses nothing`, async ({ page }) => {
      await signedIn(page)
      await page.goto('/decks')
      await page.locator(`[data-deck-id="${ENERGY.id}"]`).click()
      const name = editSheet(page).getByLabel('Deck name')
      await name.fill('Changed')
      await act(page)
      await expect(discard(page).getByRole('button', { name: 'Keep editing' })).toBeFocused()
      await discard(page).getByRole('button', { name: 'Keep editing' }).click()
      await expect(discard(page)).toHaveCount(0)
      await expect(editSheet(page).getByRole('button', { name: 'Close' })).toBeFocused()
      await expect(name).toHaveValue('Changed')

      await editSheet(page).getByRole('button', { name: 'Close' }).click()
      await discard(page).getByRole('button', { name: 'Discard changes' }).click()
      await expect(page.locator('dialog[open]')).toHaveCount(0)
      await expect(page.locator(`[data-deck-id="${ENERGY.id}"]`)).toBeFocused()
    })
  }

  // The second Esc may answer the question (Keep editing) or close natively; neither loses anything.
  test('Esc pressed over and over never closes a changed sheet', async ({ page }) => {
    await openDeck(page)
    await editSheet(page).getByLabel('Deck name').fill('Changed')
    for (let i = 0; i < 3; i++) await escTwice(page)
    await expect(editSheet(page)).toBeVisible()
    await expect(editSheet(page).getByLabel('Deck name')).toHaveValue('Changed')
  })

  for (const action of ['Save changes', 'Delete deck'] as const) {
    test(`Esc twice while "${action}" runs keeps the sheet, so a failure shows`, async ({
      page,
    }) => {
      const { fail, writes } = await openDeck(page)
      await editSheet(page).getByRole('button', { name: action }).click()
      if (action === 'Delete deck') {
        const confirm = page.getByRole('alertdialog', { name: /^Delete “/ })
        await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused()
        await confirm.getByRole('button', { name: action }).click()
      }
      await expect.poll(() => writes.length).toBe(1)
      await escTwice(page)
      await expect(editSheet(page).getByRole('button', { name: 'Saving…' })).toBeFocused()
      fail()
      await expect(editSheet(page).getByText("Couldn't save the deck")).toBeVisible()
      expect(writes).toHaveLength(1)
    })
  }

  test('Esc on the delete question returns to Delete deck', async ({ page }) => {
    await openDeck(page)
    const ask = editSheet(page).getByRole('button', { name: 'Delete deck' })
    await ask.click()
    await expect(page.getByRole('alertdialog', { name: /^Delete “/ })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(ask).toBeFocused()
  })
})

test('Esc twice on "Discard this match?" keeps logging, and the next switch asks again', async ({
  page,
}) => {
  await signedIn(page)
  await gameButton(page, 'Win').click()
  const question = page.getByRole('alertdialog', { name: 'Discard this match?' })
  // A string, since e2e specs compile without the DOM types.
  const switchTeam = () =>
    page.evaluate(
      `history.pushState(history.state, '', '/t/00000000-0000-4000-8000-00000000e2e1');
       dispatchEvent(new PopStateEvent('popstate', { state: history.state }))`,
    )
  for (let i = 0; i < 2; i++) {
    await switchTeam()
    await expect(question.getByRole('button', { name: 'Keep logging' })).toBeFocused()
    await escTwice(page)
    await expect(question).toHaveCount(0)
    await expect(page).toHaveURL(`/t/${E2E_TEAM_ID}`)
  }
  await expect(page.getByRole('group', { name: 'Add game 2 result' })).toBeVisible()
})

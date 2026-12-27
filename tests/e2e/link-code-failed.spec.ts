import { expect, test, type Page } from './fixtures'
import { buildListedMatch } from '../builders/matches'
import {
  E2E_TEAM_ID,
  gameButton,
  ME,
  savedMessage,
  signedInLogger as openLogger,
} from './logger-stub'

const TEAM = `/t/${E2E_TEAM_ID}`
const FIRST = "Couldn't open that page"
const AGAIN = "Still couldn't open that page"

async function signedInLogger(page: Page) {
  await openLogger(page)
  await page.route('**/api/v1/teams/*/decks', (route) => route.fulfill({ json: { decks: [] } }))
}

async function refuseScript(page: Page, chunk: string) {
  const script = `**/assets/${chunk}-*.js`
  await page.route(script, (route) => route.fulfill({ status: 403, body: 'challenge' }))
  return () => page.unroute(script)
}

const message = (page: Page) => page.getByRole('alert')
const note = (page: Page) => page.getByLabel('Note')
const tab = (page: Page, name: string) => page.getByRole('link', { name, exact: true })

async function typeNote(page: Page) {
  await page.getByRole('button', { name: /note/i }).click()
  await note(page).fill('Mulliganed to five')
}

/** Answers every question the page or the browser asks, and lists them. */
function answerQuestions(page: Page) {
  const questions = { asked: [] as string[], leave: true }
  page.on('dialog', async (dialog) => {
    questions.asked.push(dialog.type())
    await (dialog.type() === 'confirm' || questions.leave ? dialog.accept() : dialog.dismiss())
  })
  return questions
}

test('a tab whose page fails says so on the Log and keeps the match; Try again asks, then opens it', async ({
  page,
}) => {
  await signedInLogger(page)
  await typeNote(page)
  const questions = answerQuestions(page)
  const allow = await refuseScript(page, 'DecksPage')
  await page.evaluate('window.scrollTo(0, document.body.scrollHeight)')
  await tab(page, 'Decks').focus()
  await page.keyboard.press('Enter')

  await expect(message(page)).toContainText(FIRST)
  await expect(message(page)).toBeInViewport({ ratio: 1 })
  await expect(tab(page, 'Decks')).toBeFocused()
  await expect(page).toHaveURL(TEAM)
  await expect(note(page)).toHaveValue('Mulliganed to five')
  const heading = page.getByRole('heading', { level: 1, name: 'Log a match' })
  expect((await message(page).boundingBox())!.y).toBeLessThan((await heading.boundingBox())!.y)
  expect(questions.asked).toEqual(['confirm'])

  await allow()
  questions.leave = false
  await message(page).getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => questions.asked).toEqual(['confirm', 'beforeunload'])
  await expect(message(page)).toContainText(FIRST)
  await expect(note(page)).toHaveValue('Mulliganed to five')
  await expect(page).toHaveURL(TEAM)

  questions.leave = true
  await message(page).getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Decks' })).toBeVisible()
  await expect(page).toHaveURL(`${TEAM}/decks`)
})

test('Back to a page that fails says so in view, keeps the address, and Try again keeps the query', async ({
  page,
}) => {
  await signedInLogger(page)
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 400 })
  // An entry behind the Log for a page whose code this document has never downloaded.
  await page.evaluate(`{
    const { state } = history
    const [log, decks] = [location.href, '${TEAM}/decks?from=link']
    history.replaceState({ ...state, current: decks, position: state.position - 1 }, '', decks)
    history.pushState(state, '', log)
  }`)
  const allow = await refuseScript(page, 'DecksPage')
  await page.evaluate('window.scrollTo(0, document.body.scrollHeight)')
  await page.evaluate('window.history.back()')
  await expect(message(page)).toContainText(FIRST)
  await page.waitForTimeout(500) // the browser may put its own scroll position back after a Back
  await expect(message(page)).toBeInViewport({ ratio: 1 })
  await expect(page).toHaveURL(TEAM)

  await allow()
  await message(page).getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Decks' })).toBeVisible()
  await expect(page).toHaveURL(`${TEAM}/decks?from=link`)
})

test('a page that fails again after Try again shows the full-page message', async ({ page }) => {
  await signedInLogger(page)
  await refuseScript(page, 'DecksPage')
  await tab(page, 'Decks').click()
  await message(page).getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText("Couldn't load MagicTracking")
  await expect(page).toHaveURL(`${TEAM}/decks`)
})

test('the next failure says "Still", and Close message moves focus to the page', async ({
  page,
}) => {
  await signedInLogger(page)
  await refuseScript(page, 'DecksPage')
  await refuseScript(page, 'ResultsPage')
  await tab(page, 'Decks').click()
  await expect(message(page)).toContainText(FIRST)
  await tab(page, 'Results').click()
  await expect(message(page)).toContainText(AGAIN)
  await message(page).getByRole('button', { name: 'Close message' }).click()
  await expect(message(page)).toHaveCount(0)
  await expect(page.locator('#main')).toBeFocused()
})

test('the message stays after the match is saved', async ({ page }) => {
  await signedInLogger(page)
  await refuseScript(page, 'DecksPage')
  await page.getByRole('button', { name: "Don't know?" }).click()
  answerQuestions(page)
  await tab(page, 'Decks').click()
  await expect(message(page)).toContainText(FIRST)
  for (const result of ['Win', 'Win'] as const) await gameButton(page, result).click()
  await page.getByRole('button', { name: 'Save match' }).click()
  await expect(savedMessage(page)).toBeVisible()
  await expect(message(page)).toContainText(FIRST)
})

test('an unsaved edit survives a page that fails, and Try again asks before losing it', async ({
  page,
}) => {
  await signedInLogger(page)
  const match = buildListedMatch({ reporter: ME })
  await page.route(`**/matches/${match.id}`, (route) =>
    route.request().resourceType() === 'document'
      ? route.fallback()
      : route.fulfill({ json: match }),
  )
  await page.goto(`${TEAM}/matches/${match.id}`)
  await page.getByRole('button', { name: /^Edit/ }).click()
  await typeNote(page)
  const questions = answerQuestions(page)
  questions.leave = false
  await refuseScript(page, 'DecksPage')
  await tab(page, 'Decks').click()
  await message(page).getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => questions.asked).toEqual(['confirm', 'beforeunload'])
  await expect(message(page)).toContainText(FIRST)
  await expect(note(page)).toHaveValue('Mulliganed to five')
})

test('Privacy that fails from sign-in says so under the wordmark, and Try again opens it', async ({
  page,
}) => {
  const allow = await refuseScript(page, 'PrivacyPage')
  await page.goto('/login')
  await page.getByRole('link', { name: 'Privacy' }).click()
  await expect(message(page)).toContainText(FIRST)
  await expect(page).toHaveURL('/login')
  const google = page.getByRole('button', { name: 'Continue with Google' })
  const top = async (box: typeof google) => (await box.boundingBox())!.y
  expect(await top(message(page))).toBeGreaterThan(
    await top(page.getByRole('heading', { level: 1 })),
  )
  expect(await top(message(page))).toBeLessThan(await top(google))
  await allow()
  await message(page).getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible()
})

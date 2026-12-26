import { buildTeams } from '../builders/teams'
import { expect, test, type Page } from './fixtures'
import { E2E_TEAM_ID, signedInLogger } from './logger-stub'

/** Holds the sign-out answer until the test gives it. */
async function holdSignOut(page: Page) {
  let requests = 0
  let answer!: (status: number) => void
  const status = new Promise<number>((resolve) => (answer = resolve))
  await page.route('**/api/auth/sign-out', async (route) => {
    requests++
    await route.fulfill({ status: await status, json: {} })
  })
  return { answer, requests: () => requests }
}

async function expectWaiting(page: Page) {
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Signing out…')
  await expect(page.getByRole('status')).toContainText('Keep this page open until it finishes.')
  await expect(page).toHaveTitle('Signing out… · MagicTracking')
  await expect(page.getByRole('button')).toHaveCount(0)
  await expect(page.getByRole('navigation')).toHaveCount(0)
  await expect(page.locator('#main')).toBeFocused()
}

for (const [ending, status] of [
  ['works', 200],
  ['fails', 500],
] as const) {
  test(`a slow sign-out that ${ending} hides the team until the answer (#827)`, async ({
    page,
    isMobile,
  }) => {
    await signedInLogger(page)
    await page.route('**/api/v1/teams/*/decks', (route) => route.fulfill({ json: { decks: [] } }))
    const signOut = await holdSignOut(page)
    await page.getByRole('link', { name: 'Decks' }).click()
    const decks = `/t/${E2E_TEAM_ID}/decks`
    await expect(page).toHaveURL(decks)
    if (isMobile) await page.getByRole('button', { name: 'More' }).click()
    await page.getByRole('button', { name: 'Sign out' }).dblclick()

    await expectWaiting(page)
    expect(signOut.requests()).toBe(1)
    await expect(page.getByText('Team Thursday')).toHaveCount(0)
    expect(await page.evaluate('Object.keys(localStorage)')).toEqual([])

    await page.evaluate('history.back()')
    await expect(page).toHaveURL(decks)
    await expectWaiting(page)
    await page.keyboard.press('Shift+Tab')
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(decks)
    await expectWaiting(page)

    signOut.answer(status)
    await expect(page).toHaveURL(status === 200 ? '/login' : '/login?signout=failed')
    await expect(
      page.getByRole('button', { name: status === 200 ? 'Continue with Google' : 'Try again' }),
    ).toBeVisible()
    await expect(page.locator('#main')).toBeFocused()
  })
}

test('the invite page offers sign-in only once a slow sign-out has worked (#827)', async ({
  page,
}) => {
  await page.route('**/api/v1/teams', (route) => route.fulfill({ json: buildTeams({ teams: [] }) }))
  await page.route('**/api/v1/invites/preview', (route) =>
    route.fulfill({ json: { status: 'valid', teamName: 'Team Thursday' } }),
  )
  const signOut = await holdSignOut(page)
  await page.goto('/join#token')
  await page.getByRole('button', { name: 'Not you? Sign out' }).click()
  await expectWaiting(page)
  await expect(page.getByText('Team Thursday')).toHaveCount(0)
  await page.getByRole('link', { name: 'Skip to content' }).focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL('/join')
  await expectWaiting(page)

  signOut.answer(200)
  await expect(page.getByRole('heading', { name: 'Join Team Thursday' })).toBeFocused()
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible()
  await expect(page).toHaveURL('/join')
})

/** "Signing out…" on Decks, with Log a step forward; the answer comes as the page asks to undo a move. */
async function signingOutOnDecks(
  page: Page,
  isMobile: boolean,
  { status, undoRuns = true }: { status: number; undoRuns?: boolean },
) {
  await page.addInitScript(`{
    const send = window.fetch
    let answer
    const answered = new Promise((resolve) => (answer = resolve))
    window.fetch = (input, init) =>
      String(input.url ?? input).includes('/api/auth/sign-out') ? answered : send(input, init)
    const go = history.go.bind(history)
    history.go = (steps) => {
      if (${undoRuns}) go(steps)
      window.undoAsked = true
      answer(Response.json({}, { status: ${status} }))
    }
  }`)
  await signedInLogger(page)
  await page.route('**/api/v1/teams/*/decks', (route) => route.fulfill({ json: { decks: [] } }))
  await page.getByRole('link', { name: 'Decks' }).click()
  await expect(page).toHaveURL(DECKS)
  await page.getByRole('link', { name: 'Log', exact: true }).click()
  await expect(page).toHaveURL(`/t/${E2E_TEAM_ID}`)
  await page.evaluate('history.back()')
  await expect(page.getByRole('heading', { level: 1, name: 'Decks' })).toBeVisible()
  if (isMobile) await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expectWaiting(page)
}

const DECKS = `/t/${E2E_TEAM_ID}/decks`
const MOVES = {
  Forward: 'history.forward()',
  Back: 'history.back()',
  'the skip link': `document.querySelector('.mt-skip-link').click()`,
}
for (const [name, move] of Object.entries(MOVES)) {
  for (const status of [200, 500]) {
    test(`a ${status} that arrives while ${name} is being undone keeps its ending (#843)`, async ({
      page,
      isMobile,
    }) => {
      await signingOutOnDecks(page, isMobile, { status })
      await page.evaluate(move)
      const ending = page.getByRole('button', {
        name: status === 200 ? 'Continue with Google' : 'Try again',
      })
      await expect(ending).toBeVisible()
      expect(await page.evaluate('window.undoAsked')).toBe(true)
      await page.waitForTimeout(300) // the wrong page came back a moment after the ending
      await expect(ending).toBeVisible()
      await expect(page).toHaveURL(status === 200 ? '/login' : '/login?signout=failed')

      await page.evaluate('history.back()')
      await expect(page).toHaveURL(DECKS)
    })
  }
}

test('the ending still opens if the browser never runs the undo (#843)', async ({
  page,
  isMobile,
}) => {
  await signingOutOnDecks(page, isMobile, { status: 500, undoRuns: false })
  await page.evaluate(MOVES.Forward)
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
  await expect(page).toHaveURL('/login?signout=failed')
})

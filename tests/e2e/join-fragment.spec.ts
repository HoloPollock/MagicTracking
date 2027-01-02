import { expect, test, type Request } from './fixtures'
import { E2E_TEAM_ID, teamsList } from './logger-stub'
import { buildBootstrap } from '../builders/bootstrap'
import { buildJoin } from '../builders/teams'

// A synthetic invite token: it rides in the URL fragment, which browsers never send (#159, #202).
const TOKEN = 'e2e-synthetic-invite-token-6f1c2a9b'

test('an invite token in the fragment never reaches a request URL or Referer', async ({ page }) => {
  const sent: Request[] = []
  page.on('request', (request) => sent.push(request))
  await page.route('**/api/v1/invites/preview', (route) =>
    route.fulfill({ json: { status: 'valid', teamName: 'Team Thursday' } }),
  )
  // Signed out, stubbed: the local server has no database, and its 500 would show "Try again"
  // instead of the invite (#300).
  await page.route('**/api/v1/teams', (route) =>
    route.fulfill({
      status: 401,
      json: { error: { code: 'unauthenticated', message: 'x', requestId: 'r' } },
    }),
  )

  await page.goto(`/join#${TOKEN}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Join Team Thursday' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Continue with/ }).first()).toBeVisible()
  // The page drops the fragment once it has read it.
  expect(page.url()).not.toContain(TOKEN)
  expect(new URL(page.url()).pathname).toBe('/join')

  const preview = sent.find((r) => r.url().endsWith('/api/v1/invites/preview'))
  expect(preview?.postDataJSON()).toEqual({ token: TOKEN })
  for (const request of sent) {
    expect(request.url()).not.toContain(TOKEN)
    expect((await request.allHeaders())['referer'] ?? '').not.toContain(TOKEN)
  }
})

// The API is stubbed: previews have no real sign-in (docs/LEARNINGS.md), so the session is simulated.
test('a signed-in non-member names themselves, joins, and can rename from "Your name"', async ({
  page,
  isMobile,
}) => {
  let joined = false
  let displayName = ''
  const joinBodies: unknown[] = []
  await page.route('**/api/v1/invites/preview', (route) =>
    route.fulfill({ json: { status: 'valid', teamName: 'Team Thursday' } }),
  )
  await page.route('**/api/v1/teams', (route) =>
    route.fulfill({ json: teamsList(joined ? 'member' : null, {}, displayName) }),
  )
  await page.route('**/api/v1/teams/*/bootstrap', (route) =>
    joined
      ? route.fulfill({
          json: buildBootstrap({ viewer: { displayName }, team: { name: 'Team Thursday' } }),
        })
      : route.fulfill({
          status: 403,
          json: { error: { code: 'access_removed', message: 'x', requestId: 'r' } },
        }),
  )
  await page.route('**/api/v1/join', (route) => {
    const body = route.request().postDataJSON() as { displayName: string }
    joinBodies.push(body)
    displayName = body.displayName
    joined = true
    return route.fulfill({
      json: buildJoin('joined', { teamId: E2E_TEAM_ID }),
    })
  })

  await page.route('**/api/v1/teams/*/me/name', (route) => {
    displayName = (route.request().postDataJSON() as { displayName: string }).displayName
    return route.fulfill({
      json: { membershipId: '11111111-1111-4111-8111-111111111111', displayName, role: 'member' },
    })
  })

  await page.goto(`/join#${TOKEN}`)
  await page.getByRole('button', { name: 'Join team' }).click()
  await expect(page.getByText('Enter your name.')).toBeVisible()
  expect(joinBodies).toEqual([])
  await page.getByLabel('Your name on this team').fill(' Mina Torres ')
  await page.getByRole('button', { name: 'Join team' }).click()
  await expect(page.getByRole('status')).toContainText('Welcome to Team Thursday')
  expect(new URL(page.url()).pathname).toBe(`/t/${E2E_TEAM_ID}`)
  expect(joinBodies).toEqual([{ token: TOKEN, displayName: 'Mina Torres' }])
  expect(page.url()).not.toContain(TOKEN)

  // Rename with the keyboard only: from More on mobile, the sidebar on desktop. A roster check
  // needs real sign-in (#147).
  const more = page.getByRole('button', { name: 'More' })
  if (isMobile) {
    await more.focus()
    await page.keyboard.press('Enter')
  }
  await page.getByRole('button', { name: 'Your name Mina Torres' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: 'Your name' })).toBeVisible()
  await page.keyboard.type('Mina T.') // the old name starts selected, so typing replaces it
  await page.keyboard.press('Enter')
  await expect(page.locator('main [aria-live]')).toContainText('Teammates now see you as Mina T.')
  await expect(
    isMobile ? more : page.getByRole('button', { name: 'Your name Mina T.' }),
  ).toBeFocused()
})

// Changing only the fragment goes through the browser's history; the unit tests' `router.push` doesn't.
test('still opens the team when the same link is opened again while joining', async ({ page }) => {
  let joined = false
  let answerJoin!: () => void
  const answered = new Promise<void>((resolve) => (answerJoin = resolve))
  await page.route('**/api/v1/invites/preview', (route) =>
    route.fulfill({ json: { status: 'valid', teamName: 'Team Thursday' } }),
  )
  await page.route('**/api/v1/teams', (route) =>
    route.fulfill({ json: teamsList(joined ? 'member' : null) }),
  )
  await page.route('**/api/v1/teams/*/bootstrap', (route) =>
    route.fulfill({ json: buildBootstrap({ team: { name: 'Team Thursday' } }) }),
  )
  await page.route('**/api/v1/join', async (route) => {
    await answered
    joined = true
    await route.fulfill({ json: buildJoin('joined', { teamId: E2E_TEAM_ID }) })
  })

  await page.goto(`/join#${TOKEN}`)
  await page.getByLabel('Your name on this team').fill('Mina Torres')
  const asked = page.waitForRequest('**/api/v1/join')
  await page.getByRole('button', { name: 'Join team' }).click()
  await asked
  await page.goto(`/join#${TOKEN}`)
  await expect(page).toHaveURL(/\/join$/)
  answerJoin()
  await expect(page.getByRole('status')).toContainText('Welcome to Team Thursday')
  expect(new URL(page.url()).pathname).toBe(`/t/${E2E_TEAM_ID}`)
})

test('with two invite links open, signing in joins the team of the tab it started from', async ({
  page,
  context,
}) => {
  const teams: Record<string, string> = { [`${TOKEN}-a`]: 'Team A', [`${TOKEN}-b`]: 'Team B' }
  let cookieTeam = ''
  let signedIn = false
  let joinedTeam = ''
  const sent: string[] = []
  await context.route('**/api/v1/invites/preview', (route) => {
    const { token } = route.request().postDataJSON() as { token: string }
    cookieTeam = teams[token]!
    sent.push(`preview ${cookieTeam}`)
    return route.fulfill({ json: { status: 'valid', teamName: cookieTeam } })
  })
  await context.route('**/api/v1/teams', (route) =>
    signedIn
      ? route.fulfill({ json: teamsList(joinedTeam ? 'member' : null) })
      : route.fulfill({
          status: 401,
          json: { error: { code: 'unauthenticated', message: 'x', requestId: 'r' } },
        }),
  )
  await context.route('**/api/auth/sign-in/social', (route) => {
    sent.push('sign in')
    signedIn = true
    return route.fulfill({ json: { url: '/join' } })
  })
  await context.route('**/api/v1/join', (route) => {
    const { token } = route.request().postDataJSON() as { token?: string }
    joinedTeam = token ? teams[token]! : cookieTeam
    return route.fulfill({
      json: buildJoin('joined', { teamId: E2E_TEAM_ID, teamName: joinedTeam }),
    })
  })
  await context.route('**/api/v1/teams/*/bootstrap', (route) =>
    route.fulfill({ json: buildBootstrap({ team: { name: joinedTeam } }) }),
  )

  await page.goto(`/join#${TOKEN}-a`)
  await expect(page.getByRole('heading', { level: 1, name: 'Join Team A' })).toBeVisible()
  const other = await context.newPage()
  await other.goto(`/join#${TOKEN}-b`)
  await expect(other.getByRole('heading', { level: 1, name: 'Join Team B' })).toBeVisible()

  await page.bringToFront()
  await page.getByRole('button', { name: 'Continue with Google' }).click()
  await page.getByLabel('Your name on this team').fill('Mina Torres')
  await page.getByRole('button', { name: 'Join team' }).click()
  await expect(page.getByRole('status')).toContainText('Welcome to Team A')
  expect(joinedTeam).toBe('Team A')
  expect(sent).toEqual(['preview Team A', 'preview Team B', 'preview Team A', 'sign in'])
})

import { expect, test } from './fixtures'
import { E2E_TEAM_ID } from './logger-stub'
import { buildTeam, buildTeams } from '../builders/teams'

test('a team address you lost, with no other team, leads to the no-team page (#738)', async ({
  page,
}) => {
  await page.route('**/api/v1/teams', (route) =>
    route.fulfill({ json: buildTeams({ teams: [], removedFrom: { teamName: 'Team Thursday' } }) }),
  )
  await page.route(`**/api/v1/teams/${E2E_TEAM_ID}/bootstrap`, (route) =>
    route.fulfill({
      status: 403,
      json: { error: { code: 'access_removed', message: 'x', requestId: 'e2e' } },
    }),
  )

  await page.goto('/privacy')
  await page.goto(`/t/${E2E_TEAM_ID}/results`)
  await expect(page).toHaveURL('/access-required')
  await expect(page.getByRole('heading', { name: "You're not on a team yet" })).toBeFocused()
  await expect(page.getByText('Your access to Team Thursday was removed')).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL('/privacy') // Back skips the address that failed
  await page.goForward()
  await page.getByRole('link', { name: 'Create a team' }).click()
  await expect(page).toHaveURL('/teams/new')
  await expect(page.getByRole('heading', { name: 'Create a team' })).toBeVisible()
})

test('a teams list that fails to load offers Try again, never "no team" (#760)', async ({
  page,
}) => {
  let online = false
  await page.route('**/api/v1/teams', (route) =>
    online ? route.fulfill({ json: buildTeams({ teams: [] }) }) : route.abort(),
  )

  await page.goto('/access-required')
  const retry = page.getByRole('button', { name: 'Try again' })
  await expect(page.getByRole('heading', { name: "Couldn't load MagicTracking" })).toBeFocused()
  await expect(page.getByRole('alert')).toContainText('Check your connection, then try again.')
  await expect(page.getByText('not on a team')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  await expect(page).toHaveTitle("Couldn't load MagicTracking")

  online = true
  await retry.click()
  await expect(page.getByRole('heading', { name: "You're not on a team yet" })).toBeFocused()
  await expect(page).toHaveTitle('Team access needed · MagicTracking')
  await expect(retry).toHaveCount(0)
})

test('a listed team whose page keeps failing reloads the app once at most (#760)', async ({
  page,
}) => {
  await page.route('**/api/v1/teams', (route) =>
    route.fulfill({ json: buildTeams({ teams: [buildTeam({ teamId: E2E_TEAM_ID })] }) }),
  )
  await page.route(`**/api/v1/teams/${E2E_TEAM_ID}/bootstrap`, (route) =>
    route.fulfill({
      status: 404,
      json: { error: { code: 'not_found', message: 'x', requestId: 'e2e' } },
    }),
  )
  let loads = 0
  page.on('request', (request) => request.isNavigationRequest() && loads++)

  // The app reloads itself, which could interrupt a goto that waits for the load event.
  await page.goto('/access-required', { waitUntil: 'commit' })
  await expect(page.getByRole('heading', { name: "We can't find that team" })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  await expect(page).toHaveURL(`/t/${E2E_TEAM_ID}`)
  expect(loads).toBe(2) // the visit, then one reload to open the listed team
})

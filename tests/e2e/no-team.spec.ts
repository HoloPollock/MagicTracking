import { expect, test } from './fixtures'
import { E2E_TEAM_ID } from './logger-stub'
import { buildTeams } from '../builders/teams'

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

  await page.goto(`/t/${E2E_TEAM_ID}/results`)
  await expect(page).toHaveURL('/access-required')
  await expect(page.getByRole('heading', { name: "You're not on a team yet" })).toBeVisible()
  await expect(page.getByText('Your access to Team Thursday was removed')).toBeVisible()
  await page.getByRole('link', { name: 'Create a team' }).click()
  await expect(page).toHaveURL('/teams/new')
  await expect(page.getByRole('heading', { name: 'Create a team' })).toBeVisible()
})

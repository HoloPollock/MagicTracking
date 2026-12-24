import { expect, test } from './fixtures'
import { memberListResponseSchema } from '../../shared/contracts/team'
import { E2E_TEAM_ID, ME } from './logger-stub'
import { buildBootstrap } from '../builders/bootstrap'
import { buildTeam, buildTeams } from '../builders/teams'

test('a member leaves their only team and lands on the no-team page (#457)', async ({ page }) => {
  const flags = { multiTeam: true }
  let teams = [buildTeam({ teamId: E2E_TEAM_ID, name: 'Team Thursday' })]
  let removedFrom: { teamName: string } | null = null
  const left: string[] = []
  await page.route('**/api/v1/**', (route) => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    const base = `/api/v1/teams/${E2E_TEAM_ID}`
    if (pathname === `${base}/me` && request.method() === 'DELETE') {
      left.push(pathname)
      teams = []
      removedFrom = { teamName: 'Team Thursday' }
      return route.fulfill({ status: 204 })
    }
    if (pathname === '/api/v1/teams') {
      return route.fulfill({ json: buildTeams({ teams, flags, removedFrom }) })
    }
    if (pathname === `${base}/members`) {
      const members = [
        { ...ME, role: 'member', status: 'active', removedAt: null, isSelf: true },
        {
          membershipId: '22222222-2222-4222-8222-222222222222',
          displayName: 'Alex',
          role: 'admin',
          status: 'active',
          removedAt: null,
          isSelf: false,
        },
      ]
      return route.fulfill({ json: memberListResponseSchema.parse({ members }) })
    }
    if (pathname === `${base}/bootstrap`) {
      return route.fulfill({
        json: buildBootstrap({
          viewer: ME,
          team: { name: 'Team Thursday' },
          formats: [{ key: 'modern', label: 'Modern' }],
          flags,
        }),
      })
    }
    return route.fulfill({ status: 204 })
  })

  await page.goto(`/t/${E2E_TEAM_ID}/team`)
  await expect(page.getByRole('heading', { name: 'Leave this team' })).toBeVisible()
  await page.getByRole('button', { name: 'Leave team' }).click()
  const confirm = page.getByRole('alertdialog', { name: 'Leave Team Thursday?' })
  await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await confirm.getByRole('button', { name: 'Leave team' }).click()

  await expect(page).toHaveURL('/access-required')
  await expect(page.getByRole('heading', { name: "You're not on a team yet" })).toBeVisible()
  await expect(page.getByText('Your access to Team Thursday was removed')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Create a team' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  expect(left).toEqual([`/api/v1/teams/${E2E_TEAM_ID}/me`])
  expect(await page.evaluate(() => localStorage.getItem('mt:last-team'))).toBeNull()
})

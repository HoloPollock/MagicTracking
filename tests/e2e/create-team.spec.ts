import { expect, test } from './fixtures'
import { createTeamRequestSchema } from '../../shared/contracts/teams'
import { E2E_TEAM_ID, ME } from './logger-stub'
import { buildBootstrap } from '../builders/bootstrap'
import { buildTeam, buildTeams } from '../builders/teams'

const NEW_ID = '00000000-0000-4000-8000-0000000e2e01'

test('a member opens the switcher, creates a team, and lands on its first visit (#456)', async ({
  page,
  isMobile,
}) => {
  const created: unknown[] = []
  const flags = { multiTeam: true }
  const teams = [buildTeam({ teamId: E2E_TEAM_ID, name: 'Team Thursday' })]
  await page.route('**/api/v1/**', (route) => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    if (pathname === '/api/v1/teams' && request.method() === 'POST') {
      // Strict: the contract's shape and nothing else.
      const body = createTeamRequestSchema.parse(request.postDataJSON())
      created.push(body)
      const team = buildTeam({
        teamId: NEW_ID,
        name: body.name,
        role: 'admin',
        displayName: body.displayName,
      })
      teams.push(team)
      return route.fulfill({ status: 201, json: team })
    }
    if (pathname === '/api/v1/teams') {
      return route.fulfill({ json: buildTeams({ teams, flags }) })
    }
    const bootstrap = /^\/api\/v1\/teams\/([^/]+)\/bootstrap$/.exec(pathname)
    const team = teams.find((t) => t.teamId === bootstrap?.[1])
    if (team) {
      return route.fulfill({
        json: buildBootstrap({
          viewer: { ...ME, displayName: team.displayName, role: team.role },
          team: { name: team.name },
          formats: [{ key: 'modern', label: 'Modern' }],
          flags,
        }),
      })
    }
    return route.fulfill({ status: 204 })
  })

  await page.goto(`/t/${E2E_TEAM_ID}`)
  if (isMobile) await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('button', { name: 'Current team Team Thursday' }).click()
  const switcher = page.getByRole('dialog', { name: 'Your teams' })
  await expect(switcher.getByRole('link', { name: /Team Thursday/ })).toBeFocused()
  await switcher.getByRole('link', { name: 'Create a team' }).click()

  await expect(page).toHaveURL('/teams/new')
  await expect(page.getByRole('heading', { name: 'Create a team' })).toBeVisible()
  await expect(page.getByLabel('Your name on this team')).toHaveValue('Sam')
  await page.getByRole('button', { name: 'Create team' }).click()
  await expect(page.getByText('Enter a team name.')).toBeVisible()
  expect(created).toEqual([])
  await page.getByLabel('Team name').fill('  Friday Testing ')
  await page.getByRole('button', { name: 'Create team' }).click()

  await expect(page).toHaveURL(`/t/${NEW_ID}`)
  const ready = page.getByRole('status').filter({ hasText: 'Friday Testing is ready' })
  await expect(ready).toBeVisible()
  await expect(page.getByText('Add a deck to start logging')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Invite your team' })).toBeVisible()
  expect(created).toEqual([{ name: 'Friday Testing', displayName: 'Sam' }])
  expect(await page.evaluate(() => localStorage.getItem('mt:last-team'))).toBe(NEW_ID)
  if (isMobile) await page.getByRole('button', { name: 'More' }).click()
  await expect(page.getByRole('button', { name: 'Current team Friday Testing' })).toBeVisible()
})

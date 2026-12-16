import { expect, test } from './fixtures'
import { accessResponseSchema } from '../../shared/contracts/access'
import { bootstrapResponseSchema } from '../../shared/contracts/bootstrap'
import { memberListResponseSchema } from '../../shared/contracts/team'
import { teamsResponseSchema } from '../../shared/contracts/teams'
import { E2E_TEAM_ID, ME } from './logger-stub'

test('a member leaves their only team and lands on the no-team page (#457)', async ({ page }) => {
  const flags = { example: false, multiTeam: true }
  let teams = [{ teamId: E2E_TEAM_ID, name: 'Team Thursday', role: 'member', displayName: 'Sam' }]
  const left: string[] = []
  await page.route('**/api/v1/**', (route) => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    const base = `/api/v1/teams/${E2E_TEAM_ID}`
    if (pathname === `${base}/me` && request.method() === 'DELETE') {
      left.push(pathname)
      teams = []
      return route.fulfill({ status: 204 })
    }
    if (pathname === '/api/v1/teams') {
      return route.fulfill({ json: teamsResponseSchema.parse({ teams, flags }) })
    }
    if (pathname === '/api/v1/access') {
      const access = { access: 'removed', teamName: 'Team Thursday' }
      return route.fulfill({ json: accessResponseSchema.parse(access) })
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
        json: bootstrapResponseSchema.parse({
          viewer: { ...ME, role: 'member' },
          team: { name: 'Team Thursday' },
          capabilities: { canInvite: false, canManageMembers: false, canManageArchetypes: false },
          formats: [{ key: 'modern', label: 'Modern' }],
          decks: [],
          rememberedDeckId: null,
          archetypes: [],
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

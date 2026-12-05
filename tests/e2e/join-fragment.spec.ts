import { expect, test, type Request } from '@playwright/test'

// A synthetic invite token: it rides in the URL fragment, which browsers never send (#159, #202).
const TOKEN = 'e2e-synthetic-invite-token-6f1c2a9b'

test('an invite token in the fragment never reaches a request URL or Referer', async ({ page }) => {
  const sent: Request[] = []
  page.on('request', (request) => sent.push(request))
  await page.route('**/api/v1/invites/preview', (route) =>
    route.fulfill({ json: { status: 'valid', teamName: 'Team Thursday' } }),
  )

  await page.goto(`/join#${TOKEN}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Join Team Thursday' })).toBeVisible()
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
test('a signed-in non-member joins with one press and lands on the logger welcome', async ({
  page,
}) => {
  let joined = false
  const joinBodies: unknown[] = []
  await page.route('**/api/v1/invites/preview', (route) =>
    route.fulfill({ json: { status: 'valid', teamName: 'Team Thursday' } }),
  )
  await page.route('**/api/v1/bootstrap', (route) =>
    joined
      ? route.fulfill({
          json: {
            viewer: {
              membershipId: '11111111-1111-4111-8111-111111111111',
              displayName: 'Sam',
              role: 'member',
            },
            team: { name: 'Team Thursday' },
            capabilities: { canInvite: false, canManageMembers: false, canManageArchetypes: false },
            formats: [],
            decks: [],
            rememberedDeckId: null,
            archetypes: [],
          },
        })
      : route.fulfill({
          status: 403,
          json: { error: { code: 'access_removed', message: 'x', requestId: 'r' } },
        }),
  )
  await page.route('**/api/v1/join', (route) => {
    joinBodies.push(route.request().postDataJSON())
    joined = true
    return route.fulfill({ json: { outcome: 'joined', teamName: 'Team Thursday' } })
  })

  await page.goto(`/join#${TOKEN}`)
  await page.getByRole('button', { name: 'Join team' }).click()
  await expect(page.getByRole('status')).toContainText('Welcome to Team Thursday')
  expect(new URL(page.url()).pathname).toBe('/')
  expect(joinBodies).toEqual([{ token: TOKEN }])
  expect(page.url()).not.toContain(TOKEN)
})

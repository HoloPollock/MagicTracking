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

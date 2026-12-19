import { expect, test, type Page } from './fixtures'

/** Records every `/api/` request the page makes. */
function apiRequests(page: Page) {
  const urls: string[] = []
  page.on('request', (req) => {
    if (new URL(req.url()).pathname.startsWith('/api/')) urls.push(req.url())
  })
  return urls
}

test('/privacy loads directly with no session and makes no API request', async ({ page }) => {
  const api = apiRequests(page)
  await page.goto('/privacy')

  await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
  await expect(page).toHaveURL(/\/privacy$/)
  await expect(page).toHaveTitle('Privacy · MagicTracking')
  await expect(page.getByRole('navigation')).toHaveCount(0)
  await expect(page.getByText('quinn@goodbyte.ca')).toHaveCount(3)
  // A few distinctive lines from the approved wording, so a copy drift fails here.
  await expect(page.getByText('Last updated 7 Dec 2026')).toBeVisible()
  await expect(page.getByText('run by goodbyte')).toBeVisible()
  await expect(page.getByText('7 days, renewed while you use the app')).toBeVisible()
  await expect(
    page.getByText("keep your decks, matches and notes, so your teammates' results still add up."),
  ).toBeVisible()
  // Retention facts (#513): toHaveText matches the whole line with whitespace collapsed.
  const item = page.getByRole('listitem')
  await expect(item.filter({ hasText: 'Match saves:' })).toHaveText(
    "Match saves: we keep a copy of each save, without its note, for 24 hours, so a save that's sent twice is only logged once.",
  )
  await expect(item.filter({ hasText: 'Backups:' })).toHaveText(
    'Backups: the database keeps a restore history for 7 days.',
  )
  await expect(
    page.getByText('Copies in the restore history are gone within 7 days.'),
  ).toBeVisible()

  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible()
  expect(api).toEqual([])
})

test('sign-in links to /privacy, and /privacy links back to sign-in', async ({ page }) => {
  await page.goto('/login')
  await page.getByRole('link', { name: 'Privacy' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible()
  await expect(page).toHaveURL(/\/privacy$/)

  await page.getByRole('link', { name: 'Back to sign in' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'MagicTracking' })).toBeVisible()
  await expect(page).toHaveURL(/\/login$/)
})

test('the privacy page fits the viewport with no sideways scroll', async ({ page }) => {
  await page.goto('/privacy')
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible()
  const overflow = await page.evaluate<number>(
    'document.documentElement.scrollWidth - document.documentElement.clientWidth',
  )
  expect(overflow).toBe(0)
})

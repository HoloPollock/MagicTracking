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
  await expect(page.getByText('Last updated 26 Dec 2026')).toBeVisible()
  await expect(page.getByRole('time')).toHaveAttribute('datetime', '2026-12-26')
  await expect(page.getByText('run by goodbyte')).toBeVisible()
  await expect(page.getByText('7 days, renewed while you use the app')).toBeVisible()
  await expect(
    page.getByText("keep your decks, matches and notes, so your teammates' results still add up."),
  ).toBeVisible()
  // Retention facts (#513): toHaveText matches the whole line with whitespace collapsed.
  const item = page.getByRole('listitem')
  await expect(item.filter({ hasText: 'Match saves:' })).toHaveText(
    "Match saves: we keep a copy of each save, without its note, for up to 2 days, so a save that's sent twice is only logged once.",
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

test('/privacy says what match details, seasons and this browser keep', async ({ page }) => {
  await page.goto('/privacy')
  const lines = (section: string) =>
    page.getByRole('region', { name: section, exact: true }).locator('li, p')

  await expect(lines('What we keep').filter({ hasText: 'Your decks and matches.' })).toHaveText(
    "Your decks and matches. The decks you save, and for each match: the date, the format, your deck and its archetype, the opponent's archetype (or Unknown), each game's result, and any note you add. If you mark your opponent as a teammate, the match also holds who they were. If you add details, a match also holds the platform, the play context (such as Testing or Tournament), and whether you were on the play or on the draw in game 1.",
  )
  await expect(lines('What we keep').filter({ hasText: 'seasons and timezone' })).toHaveText(
    "Your team's seasons and timezone. If your team uses seasons: the name, format and dates an admin gives each one, and the team's timezone, which decides when a season's days start and end. An admin chooses the timezone. The form fills it in from their browser, and they can change it before saving.",
  )
  await expect(lines('In your browser')).toHaveText([
    'A cookie that keeps you signed in. No tracking cookies.',
    'When you sign in: a short-lived cookie that keeps the sign-in safe, and your choice of Google or Discord until you close the tab.',
    "While you join a team: a short-lived cookie with your invite, and the team's name until you join or close the tab.",
    'The last team you opened, so the app opens there next time.',
    'The last deck you used, so the next match is quicker to log.',
    'The platform and play context of your last match, if you set them. They fill in the next match you log within 12 hours.',
    'Signing out removes your sign-in and the remembered team, deck, platform and play context from this browser.',
  ])
  await expect(lines('Who can see it').filter({ hasText: 'Everyone on your team' })).toHaveText(
    "Your team. Everyone on your team can see your name, decks, matches, notes and results, and the team's seasons and timezone. Only you can change your own matches and decks. Only admins can change seasons and the timezone.",
  )
  await expect(lines('How long we keep it').filter({ hasText: 'seasons and timezone' })).toHaveText(
    "Your team's seasons and timezone: while your team uses MagicTracking. An admin can change them, or delete a season, at any time. They stay if the admin who set them leaves or deletes their account.",
  )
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

import { expect, test, type Page } from '@playwright/test'

const discord = (page: Page, logo: 'black' | 'white') =>
  page
    .getByRole('button', { name: 'Continue with Discord' })
    .locator(`img.mt-provider__logo--on-${logo === 'black' ? 'light' : 'dark'}`)

test('/login leads with the wordmark and shows the provider logos', async ({ page }) => {
  await page.goto('/login')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('MagicTracking')
  await expect(page).toHaveTitle('Sign in · MagicTracking')
  // Hidden from sight, but screen readers hear the page's purpose.
  const purpose = page.getByRole('heading', { level: 2, name: 'Sign in' })
  await expect(purpose).toBeAttached()
  await expect(purpose).toHaveClass(/mt-sr-only/)
  const google = page.getByRole('button', { name: 'Continue with Google' }).locator('img')
  await expect(google).toBeVisible()
  // The raster G decoded (60×60 for 3×), so Safari draws it rather than a blank box.
  await expect(google).toHaveAttribute('src', /google-g.*\.png$/)
  await expect
    .poll(() => google.evaluate((img) => (img as unknown as { naturalWidth: number }).naturalWidth))
    .toBe(60)
})

test('Discord uses its black symbol in light mode and white in dark, following data-theme', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/login')
  await expect(discord(page, 'black')).toBeVisible()
  await expect(discord(page, 'white')).toBeHidden()

  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(discord(page, 'white')).toBeVisible()
  await expect(discord(page, 'black')).toBeHidden()

  // An explicit theme wins over the system scheme.
  await page.evaluate("document.documentElement.dataset.theme = 'light'")
  await expect(discord(page, 'black')).toBeVisible()
  await page.emulateMedia({ colorScheme: 'light' })
  await page.evaluate("document.documentElement.dataset.theme = 'dark'")
  await expect(discord(page, 'white')).toBeVisible()
  await expect(discord(page, 'black')).toBeHidden()
})

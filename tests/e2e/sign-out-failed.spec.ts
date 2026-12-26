import { expect, test } from './fixtures'
import { E2E_TEAM_ID, signedInLogger } from './logger-stub'

for (const failure of ['no answer', 429] as const) {
  test(`a sign-out that fails says so, and trying again signs out (${failure})`, async ({
    page,
    isMobile,
  }) => {
    await signedInLogger(page)
    let works = false
    let requests = 0
    await page.route('**/api/auth/sign-out', (route) => {
      requests++
      if (works) return route.fulfill({ json: { success: true } })
      return failure === 429
        ? route.fulfill({ status: 429, body: 'Too many requests' })
        : route.abort('connectionreset')
    })
    if (isMobile) await page.getByRole('button', { name: 'More' }).click()
    await page.getByRole('button', { name: 'Sign out' }).click()

    const alert = page.getByRole('alert')
    const retry = page.getByRole('button', { name: 'Try again' })
    await expect(page).toHaveURL('/login?signout=failed')
    await expect(page).toHaveTitle("Sign-out didn't finish · MagicTracking")
    await expect(alert).toContainText("Sign-out didn't finish")
    await expect(alert).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole('button')).toHaveText(['Try again'])
    expect(await page.evaluate('Object.keys(localStorage)')).toEqual([])
    await expect(page.locator('#main')).toBeFocused()

    await page.reload()
    await expect(alert).toContainText('Try again before you leave.')

    await retry.focus()
    await page.keyboard.press('Enter')
    await expect(alert).toContainText("Sign-out still didn't finish")
    await expect(alert).toContainText(failure === 429 ? 'Wait a minute' : 'Check your connection')
    await expect(retry).toBeFocused()

    works = true
    await retry.click()
    await expect(page).toHaveURL('/login')
    await expect(page).toHaveTitle('Sign in · MagicTracking')
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible()
    await expect(alert).toHaveCount(0)
    await expect(page.locator('#main')).toBeFocused()
    expect(requests).toBe(3)

    await page.goBack()
    await expect(page).toHaveURL(`/t/${E2E_TEAM_ID}`)
  })
}

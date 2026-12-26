import { expect, test } from './fixtures'
import { E2E_TEAM_ID, gameButton, signedInLogger } from './logger-stub'

test('Sign out asks before it drops an unsaved match (#837)', async ({ page, isMobile }) => {
  await signedInLogger(page)
  let requests = 0
  await page.route('**/api/auth/sign-out', (route) => {
    requests++
    return route.fulfill({ json: { success: true } })
  })
  const questions: string[] = []
  let accept = false
  page.on('dialog', (dialog) => {
    questions.push(dialog.message())
    return accept ? dialog.accept() : dialog.dismiss()
  })
  const games = page.getByRole('list', { name: 'Games entered' }).getByText('Game 1: Win')
  await gameButton(page, 'Win').click()
  await expect(games).toHaveCount(1)

  const signOut = page.getByRole('button', { name: 'Sign out' })
  if (isMobile) await page.getByRole('button', { name: 'More' }).click()
  await signOut.click()
  expect(questions).toEqual(['Leave without saving this match?'])
  await page.waitForTimeout(500) // "Signing out…" would show after 0.4 seconds
  expect(requests).toBe(0)
  await expect(page).toHaveURL(`/t/${E2E_TEAM_ID}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Log a match' })).toBeVisible()
  await expect(games).toHaveCount(1)
  expect(await page.evaluate('document.activeElement === document.body')).toBe(false)

  accept = true
  await signOut.click()
  await expect(page).toHaveURL('/login')
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible()
  expect(questions).toHaveLength(2)
  expect(requests).toBe(1)
})

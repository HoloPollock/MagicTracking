import { expect, test } from '@playwright/test'
import {
  gameButton,
  opponentBox,
  options,
  savedMessage,
  signedInLogger,
  TEAMMATE,
} from './logger-stub'

// #421: the optional "Opponent was a teammate" choice, end to end against the contract-checked
// API stub (previews have no real sign-in, docs/LEARNINGS.md).

test('a match against a teammate sends the choice, names it when saved, then clears it', async ({
  page,
}) => {
  const { sent } = await signedInLogger(page)
  await opponentBox(page).click()
  await options(page).filter({ hasText: 'Amulet Titan' }).click()
  await gameButton(page, 'Win').click()
  await gameButton(page, 'Win').click()

  await page.getByRole('button', { name: 'Opponent was a teammate (optional)' }).click()
  const sheet = page.getByRole('dialog', { name: 'Which teammate did you play?' })
  const teammates = sheet.getByRole('listbox', { name: 'Teammates' }).getByRole('option')
  // Active members A–Z; you and members who have left are not offered.
  await expect(teammates).toHaveText(['Alex', 'Priya'])
  await teammates.filter({ hasText: 'Priya' }).click()
  await expect(sheet).toBeHidden()
  await expect(page.getByRole('button', { name: 'Clear teammate opponent' })).toBeFocused()
  await expect(page.getByRole('group', { name: 'Teammate opponent (optional)' })).toContainText(
    'Priya',
  )

  await page.getByRole('button', { name: 'Save match' }).click()
  await expect(savedMessage(page)).toBeVisible()
  await expect(page.getByRole('status').first()).toContainText('against teammate Priya')
  expect(sent.matches[0]).toMatchObject({ opponentMember: TEAMMATE.membershipId })
  // Cleared with the other match fields.
  await expect(
    page.getByRole('button', { name: 'Opponent was a teammate (optional)' }),
  ).toBeVisible()
})

test('a routine log never opens or sends the teammate choice', async ({ page }) => {
  const { sent } = await signedInLogger(page)
  await opponentBox(page).click()
  await options(page).filter({ hasText: 'Amulet Titan' }).click()
  await gameButton(page, 'Win').click()
  await gameButton(page, 'Win').click()
  await page.getByRole('button', { name: 'Save match' }).click()
  await expect(savedMessage(page)).toBeVisible()
  expect(sent.matches[0]).not.toHaveProperty('opponentMember')
})

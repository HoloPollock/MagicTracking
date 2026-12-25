import { expect, test } from './fixtures'
import { gameButton, savedMessage, signedInLogger } from './logger-stub'

test('two matches in a row: the second keeps platform and play context (#550, #678)', async ({
  page,
}) => {
  const { sent } = await signedInLogger(page, 'member', { matchDetails: true })
  const log = async () => {
    await page.getByRole('button', { name: "Don't know? Mark as Unknown" }).click()
    for (let i = 0; i < 2; i++) await gameButton(page, 'Win').click()
    await page.getByRole('button', { name: 'Save match' }).click()
    await expect(savedMessage(page)).toBeVisible()
  }
  await page.getByRole('button', { name: 'Add details (optional)' }).click()
  const choose = (group: string, name: string) =>
    page.getByRole('radiogroup', { name: group }).getByRole('radio', { name }).click()
  await choose('Platform', 'Magic Arena')
  await choose('Play context', 'Tournament')
  await choose('Play or draw (game 1)', 'On the draw')
  await page.getByRole('button', { name: 'Details (optional)', exact: true }).click()
  await expect(
    page.getByRole('button', { name: 'Change details: Magic Arena, Tournament, On the draw' }),
  ).toBeFocused()
  await log()
  await expect(page.getByText('Modern · Magic Arena · Tournament · On the draw')).toBeVisible()
  await expect(
    page.getByRole('button', {
      name: 'Change details: Magic Arena, Tournament Same as your last match',
    }),
  ).toBeVisible()

  await log()
  expect(sent.matches).toHaveLength(2)
  expect(sent.matches[0]).toMatchObject({
    platform: 'magic_arena',
    playContext: 'tournament',
    playDraw: 'draw',
  })
  expect(sent.matches[1]).toMatchObject({ platform: 'magic_arena', playContext: 'tournament' })
  expect(sent.matches[1]).not.toHaveProperty('playDraw')

  await page.reload()
  await page.getByRole('button', { name: 'Clear details' }).click()
  await log()
  for (const field of ['platform', 'playContext', 'playDraw']) {
    expect(sent.matches[2]).not.toHaveProperty(field)
  }
  await expect(page.getByRole('button', { name: 'Add details (optional)' })).toBeVisible()
})

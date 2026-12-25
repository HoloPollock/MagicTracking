import { editMatchRequestSchema, type EditMatchRequest } from '../../shared/contracts/matches'
import { buildListedMatch } from '../builders/matches'
import { expect, test } from './fixtures'
import { ME, signedInLogger } from './logger-stub'

test('details are set, changed, and cleared on a match that had none (#551)', async ({ page }) => {
  await signedInLogger(page, 'member', { matchDetails: true })
  let match = buildListedMatch({ reporter: ME })
  const sent: EditMatchRequest[] = []
  await page.route(`**/api/v1/**/matches/${match.id}`, (route) => {
    const request = route.request()
    if (request.method() === 'PATCH') {
      const edit = editMatchRequestSchema.parse(request.postDataJSON())
      sent.push(edit)
      const {
        platform = match.platform,
        playContext = match.playContext,
        playDraw = match.playDraw,
      } = edit
      match = { ...match, platform, playContext, playDraw, version: match.version + 1 }
    }
    return route.fulfill({ json: match })
  })
  const details = page.getByRole('region', { name: 'Match details' })
  const row = (term: string) => details.getByRole('term').filter({ hasText: term })
  const choose = (group: string, name: string) =>
    page.getByRole('radiogroup', { name: group }).getByRole('radio', { name }).click()
  const edit = () => page.getByRole('button', { name: 'Edit match' }).click()
  const save = async () => {
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('Changes saved')).toBeVisible()
  }

  await page.goto(`/matches/${match.id}`)
  await expect(details).toBeVisible()
  await expect(row('Platform')).toHaveCount(0)

  await edit()
  await page.getByRole('button', { name: 'Add details (optional)' }).click()
  await choose('Platform', 'Magic Online')
  await choose('Play or draw (game 1)', 'On the play')
  await save()
  await expect(details.getByText('Magic Online')).toBeVisible()
  await expect(details.getByText('On the play in game 1')).toBeVisible()

  await edit()
  await page.getByRole('button', { name: 'Change details: Magic Online, On the play' }).click()
  await choose('Platform', 'Paper')
  await choose('Play or draw (game 1)', 'Not set')
  await save()
  await expect(details.getByText('Paper')).toBeVisible()
  await expect(row('Play or draw')).toHaveCount(0)

  await edit()
  await page.getByRole('button', { name: 'Clear details' }).click()
  await save()
  await expect(row('Platform')).toHaveCount(0)

  const values = sent.map(({ platform, playContext, playDraw }) => [
    platform,
    playContext,
    playDraw,
  ])
  expect(values).toEqual([
    ['magic_online', undefined, 'play'],
    ['paper', undefined, null],
    [null, undefined, undefined],
  ])
})

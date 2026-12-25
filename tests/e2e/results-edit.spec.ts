import { editMatchRequestSchema } from '../../shared/contracts/matches'
import { buildListedMatch, buildMatchList } from '../builders/matches'
import { buildMatchups, buildSummary } from '../builders/reports'
import { expect, test } from './fixtures'
import { endpointPath, ME, signedInLogger } from './logger-stub'

test('Edit in Recent matches opens the edit form, once (#736)', async ({ page }) => {
  await signedInLogger(page)
  let match = buildListedMatch({ reporter: ME })
  await page.route('**/api/v1/**', (route) => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    switch (`${request.method()} ${endpointPath(pathname)}`) {
      case 'GET /reports/summary':
        return route.fulfill({ json: buildSummary({ wins: 1 }) })
      case 'GET /reports/matchups':
        return route.fulfill({
          json: buildMatchups({ groupBy: searchParams.get('groupBy') as 'deck' }),
        })
      case 'GET /matches':
        return route.fulfill({ json: buildMatchList({ items: [match] }) })
      case 'GET /decks':
        return route.fulfill({ json: { decks: [] } })
      case `PATCH /matches/${match.id}`: {
        const { note = null } = editMatchRequestSchema.parse(request.postDataJSON())
        match = { ...match, note, version: match.version + 1 }
        return route.fulfill({ json: match })
      }
      case `GET /matches/${match.id}`:
        return route.fulfill({ json: match })
      default:
        return route.fallback()
    }
  })
  const form = page.getByRole('form', { name: 'Edit match' })
  const results = page.getByRole('heading', { name: 'Results', level: 1 })
  const detailsWithoutForm = async () => {
    await expect(page.getByRole('heading', { name: 'Match details', level: 1 })).toBeVisible()
    await expect(form).toHaveCount(0)
  }

  await page.goto('/results')
  await page.getByRole('link', { name: /^Edit match from/ }).click()
  await expect(form).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Edit match' })).toBeFocused()

  await page.getByRole('button', { name: /^Add note/ }).click()
  await page.getByRole('textbox', { name: 'Note' }).fill('Kept a slow hand.')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Changes saved')).toBeVisible()

  await page.goBack()
  await expect(results).toBeVisible()
  await page.goForward()
  await detailsWithoutForm()
  await page.reload()
  await detailsWithoutForm()

  await page.goBack()
  await expect(results).toBeVisible()
  await page.getByRole('link', { name: /^View match from/ }).click()
  await detailsWithoutForm()
})

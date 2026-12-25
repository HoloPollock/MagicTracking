import { buildMatchList } from '../builders/matches'
import { buildMatchupRow, buildMatchups, buildSummary } from '../builders/reports'
import { expect, test } from './fixtures'
import { endpointPath, signedInLogger } from './logger-stub'

const RECORDS = {
  all: { wins: 12, losses: 7, draws: 1 },
  magic_online: { wins: 5, losses: 2 },
  not_set: { wins: 4, losses: 3 },
}

test('results narrow to one platform, then to matches with none recorded (#639)', async ({
  page,
}) => {
  await signedInLogger(page, 'member', { matchDetails: true })
  await page.route('**/api/v1/**', (route) => {
    const { pathname, searchParams } = new URL(route.request().url())
    const record = RECORDS[(searchParams.get('platform') ?? 'all') as keyof typeof RECORDS]
    switch (`${route.request().method()} ${endpointPath(pathname)}`) {
      case 'GET /reports/summary':
        return route.fulfill({ json: buildSummary(record) })
      case 'GET /reports/matchups':
        return route.fulfill({
          json: buildMatchups({
            groupBy: searchParams.get('groupBy') as 'deck',
            rows: [buildMatchupRow(record)],
          }),
        })
      case 'GET /matches':
        return route.fulfill({ json: buildMatchList() })
      case 'GET /decks':
        return route.fulfill({ json: { decks: [] } })
      default:
        return route.fallback()
    }
  })
  const sheet = page.getByRole('dialog', { name: 'Filters' })
  const filterBy = async (platform: string) => {
    await page.getByRole('button', { name: 'Filters', exact: true }).click()
    await sheet.getByLabel('Platform').selectOption(platform)
    await sheet.getByRole('button', { name: 'Show results' }).click()
  }

  await page.goto('/results')
  await expect(page.getByText('12–7–1 W–L–D')).toBeVisible()

  await filterBy('Magic Online')
  await expect(page.getByText('Showing Magic Online')).toBeVisible()
  await expect(page.getByText('5–2–0 W–L–D')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Showing Magic Online')).toBeVisible()
  await expect(page.getByText('5–2–0 W–L–D')).toBeVisible()

  await filterBy('Not set')
  await expect(page.getByText('Showing Platform not set')).toBeVisible()
  await expect(page.getByText('4–3–0 W–L–D')).toBeVisible()
  await page.goBack()
  await expect(page.getByText('5–2–0 W–L–D')).toBeVisible()
})

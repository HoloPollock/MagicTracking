import { buildMatchList } from '../builders/matches'
import { buildMatchupRow, buildMatchups, buildSummary } from '../builders/reports'
import { buildSeason, buildSeasonList } from '../builders/seasons'
import { expect, test } from './fixtures'
import { endpointPath, signedInLogger } from './logger-stub'

const SPRING = buildSeason()

test('picking a format shows its running season, and Show all seasons goes back to every match (#650)', async ({
  page,
}) => {
  const asked: (string | null)[] = []
  await signedInLogger(page, 'member', { seasons: true })
  await page.route('**/api/v1/**', (route) => {
    const { pathname, searchParams } = new URL(route.request().url())
    const inSeason = searchParams.get('season') === SPRING.id
    const record = inSeason ? { wins: 5, losses: 2 } : { wins: 12, losses: 7, draws: 1 }
    switch (`${route.request().method()} ${endpointPath(pathname)}`) {
      case 'GET /seasons':
        return route.fulfill({ json: buildSeasonList({ seasons: [SPRING] }) })
      case 'GET /reports/summary':
        asked.push(searchParams.get('season'))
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
  await page.goto('/')
  await page.getByRole('link', { name: 'Results' }).click()
  await expect(page.getByText('12–7–1 W–L–D')).toBeVisible()

  const filters = page.getByRole('button', { name: 'Filters', exact: true })
  await filters.click()
  const sheet = page.getByRole('dialog', { name: 'Filters' })
  await sheet.getByRole('radio', { name: 'Modern' }).click()
  await expect(sheet.getByLabel('Season')).toHaveValue(SPRING.id)
  await expect(sheet.getByText("Spring is running, so it's selected.")).toBeVisible()
  await sheet.getByRole('button', { name: 'Show results' }).click()

  await expect(page.getByText('Showing Modern · Spring')).toBeVisible()
  await expect(page.getByText('5–2–0 W–L–D')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Showing Modern · Spring')).toBeVisible()
  await expect(page.getByText('5–2–0 W–L–D')).toBeVisible()

  await page.getByRole('button', { name: 'Show all seasons' }).click()
  await expect(page.getByText('Showing Modern · All seasons')).toBeVisible()
  await expect(page.getByText('12–7–1 W–L–D')).toBeVisible()
  await expect(filters).toBeFocused()
  await page.goBack()
  await expect(page.getByText('5–2–0 W–L–D')).toBeVisible()
  expect(asked).toEqual([null, SPRING.id, SPRING.id, null, SPRING.id])
})

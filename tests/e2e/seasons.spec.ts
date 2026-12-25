import {
  createSeasonRequestSchema,
  timeZoneSettingSchema,
  type Season,
} from '../../shared/contracts/seasons'
import { buildMatchList } from '../builders/matches'
import { buildMatchups, buildSummary } from '../builders/reports'
import { buildSeason, buildSeasonList } from '../builders/seasons'
import { expect, test, type Page } from './fixtures'
import { E2E_TEAM_ID, endpointPath, signedInLogger } from './logger-stub'

test.use({ timezoneId: 'America/New_York' })

/** An admin on a team with no timezone and no seasons. Records writes, and counts summary reads. */
async function admin(page: Page, seasonsOn: boolean) {
  const sent: string[] = []
  const reads = { summary: 0 }
  let timeZone: string | null = null
  let seasons: Season[] = []
  await signedInLogger(page, 'admin', { seasons: seasonsOn })
  await page.route('**/api/v1/**', (route) => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    const call = `${request.method()} ${endpointPath(pathname)}`
    switch (call) {
      case 'GET /seasons':
        return route.fulfill({ json: buildSeasonList({ timeZone, seasons }) })
      case 'PUT /time-zone': {
        const setting = timeZoneSettingSchema.parse(request.postDataJSON())
        sent.push(`${call} ${setting.timeZone}`)
        timeZone = setting.timeZone
        return route.fulfill({ json: setting })
      }
      case 'POST /seasons': {
        const { endsOn = null, ...body } = createSeasonRequestSchema.parse(request.postDataJSON())
        sent.push(`${call} ${body.name}`)
        const season = buildSeason({ ...body, endsOn, lastDay: endsOn, status: 'upcoming' })
        seasons = [season]
        return route.fulfill({ status: 201, json: season })
      }
      case 'GET /reports/summary':
        reads.summary++
        return route.fulfill({ json: buildSummary() })
      case 'GET /reports/matchups':
        return route.fulfill({
          json: buildMatchups({ groupBy: searchParams.get('groupBy') as 'deck' }),
        })
      case 'GET /matches':
        return route.fulfill({ json: buildMatchList() })
      default:
        return route.fallback()
    }
  })
  return { sent, reads }
}

/** Through the sidebar on desktop, or the More menu on a phone. */
async function goToSeasons(page: Page) {
  const more = page.getByRole('button', { name: 'More' })
  if (await more.isVisible()) await more.click()
  await page.getByRole('link', { name: 'Seasons' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Seasons' })).toBeVisible()
}

for (let run = 1; run <= 20; run++)
  test(`run ${run}: an admin adds the first season, sees it in the list, and Results loads again (#649)`, async ({
    page,
  }) => {
    const { sent, reads } = await admin(page, true)
    const results = page.getByRole('link', { name: 'Results' })
    await results.click()
    await expect.poll(() => reads.summary).toBe(1)
    await goToSeasons(page)
    await expect(page.getByText('No seasons yet')).toBeVisible()

    await page.getByRole('button', { name: 'New season' }).click()
    const sheet = page.getByRole('dialog', { name: 'New season' })
    await expect(sheet.getByRole('radio', { name: 'Modern' })).toBeFocused()
    await expect(sheet.getByLabel('Team timezone')).toHaveValue('America/New_York')
    await sheet.getByRole('radio', { name: 'Pioneer' }).click()
    await sheet.getByLabel('Name').fill('Spring RCQ')
    await sheet.getByLabel('First day').fill('2999-03-01')
    await sheet.getByRole('button', { name: 'Add season' }).click()

    await expect(sheet).toBeHidden()
    await expect(page.getByText('Spring RCQ added')).toBeVisible()
    const list = page.getByRole('region', { name: 'Pioneer' })
    await expect(list.getByRole('listitem')).toContainText(/Spring RCQ.*From 1\sMar\s2999/)
    await expect(page.getByRole('region', { name: 'Timezone' })).toContainText('America/New York')
    await expect(page.getByRole('button', { name: 'New season' })).toBeFocused()
    expect(sent).toEqual(['PUT /time-zone America/New_York', 'POST /seasons Spring RCQ'])

    await results.click()
    await expect.poll(() => reads.summary).toBe(2)
  })

test('a first day in the past asks before adding, and Esc goes back to the form (#649)', async ({
  page,
}) => {
  const { sent } = await admin(page, true)
  await goToSeasons(page)
  await page.getByRole('button', { name: 'New season' }).click()
  const sheet = page.getByRole('dialog', { name: 'New season' })
  await sheet.getByRole('radio', { name: 'Modern' }).click()
  await sheet.getByLabel('Name').fill('Winter')
  await sheet.getByLabel('First day').fill('2020-01-06')
  await sheet.getByRole('button', { name: 'Add season' }).click()

  const confirm = page.getByRole('alertdialog', { name: 'Add a season that already started?' })
  await expect(confirm.getByRole('button', { name: 'Go back' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(confirm).toBeHidden()
  await expect(sheet.getByLabel('Name')).toHaveValue('Winter')
  expect(sent).toEqual([])

  await sheet.getByRole('button', { name: 'Add season' }).click()
  await confirm.getByRole('button', { name: 'Add season' }).click()
  await expect(page.getByText('Winter added')).toBeVisible()
})

test('with the flag off there is no entry, and the address is "Page not found" (#649)', async ({
  page,
}) => {
  await admin(page, false)
  const more = page.getByRole('button', { name: 'More' })
  if (await more.isVisible()) await more.click()
  await expect(page.getByRole('link', { name: 'Archetypes' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Seasons' })).toHaveCount(0)
  await page.goto(`/t/${E2E_TEAM_ID}/seasons`)
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible()
})

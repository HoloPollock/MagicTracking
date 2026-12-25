import { editMatchRequestSchema, type ListedMatch } from '../../shared/contracts/matches'
import { reportFiltersSchema } from '../../shared/contracts/reports'
import type { FlagOverrides } from '../builders/bootstrap'
import { buildListedMatch, buildMatchList } from '../builders/matches'
import { buildMatchups, buildSummary } from '../builders/reports'
import { buildSeason, buildSeasonList } from '../builders/seasons'
import { expect, test, type Page } from './fixtures'
import {
  E2E_TEAM_ID,
  ENERGY,
  endpointPath,
  gameButton,
  ME,
  savedMessage,
  signedInLogger,
} from './logger-stub'

// P0.5 acceptance (ROADMAP M14): both flags on together, and both off. What one feature does alone
// is in the acceptance-logger-entry, match-details, match-edit-details, results-details,
// results-seasons and seasons specs.

const WINTER = buildSeason({
  name: 'Winter',
  startsOn: '2026-11-30',
  endsOn: null,
  lastDay: null,
})
const ownMatch = (over: Partial<ListedMatch> = {}) =>
  buildListedMatch({
    id: 'e2000000-0000-4000-8000-000000000001',
    reporter: ME,
    deck: { id: ENERGY.id, name: ENERGY.name },
    format: 'modern',
    ownArchetype: ENERGY.archetype,
    ...over,
  })

/** A member's team with Winter running and `matches` in it, filtered the way the server would. */
async function member(page: Page, flags: FlagOverrides, matches: ListedMatch[] = []) {
  const { sent } = await signedInLogger(page, 'member', flags)
  await page.route('**/api/v1/**', (route) => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    const path = endpointPath(pathname)
    const { platform, context, season } = reportFiltersSchema.parse(
      Object.fromEntries(searchParams),
    )
    const found = matches.filter(
      (m) =>
        (!platform || (m.platform ?? 'not_set') === platform) &&
        (!context || (m.playContext ?? 'not_set') === context) &&
        (!season || season === WINTER.id),
    )
    const opened = matches.findIndex((m) => path === `/matches/${m.id}`)
    if (opened >= 0) {
      const match = matches[opened]!
      if (request.method() === 'PATCH') {
        const { platform, playContext, playDraw } = editMatchRequestSchema.parse(
          request.postDataJSON(),
        )
        matches[opened] = {
          ...match,
          ...(platform !== undefined && { platform }),
          ...(playContext !== undefined && { playContext }),
          ...(playDraw !== undefined && { playDraw }),
          version: match.version + 1,
        }
      }
      return route.fulfill({ json: matches[opened] })
    }
    switch (`${request.method()} ${path}`) {
      case 'GET /seasons':
        return route.fulfill({ json: buildSeasonList({ seasons: [WINTER] }) })
      case 'GET /reports/summary':
        return route.fulfill({ json: buildSummary({ wins: found.length }) })
      case 'GET /reports/matchups':
        return route.fulfill({
          json: buildMatchups({ groupBy: searchParams.get('groupBy') as 'deck' }),
        })
      case 'GET /matches':
        return route.fulfill({ json: buildMatchList({ items: found }) })
      case 'GET /decks':
        return route.fulfill({ json: { decks: [] } })
      default:
        return route.fallback()
    }
  })
  return { sent, matches }
}

const details = (page: Page) => page.getByRole('region', { name: 'Match details' })
const detailRows = (page: Page) =>
  details(page)
    .getByRole('term')
    .filter({ hasText: /^(Play or draw|Platform|Play context)$/ })
const recentTable = (page: Page) => page.getByRole('region', { name: 'Recent matches (my)' })
const recentMatches = (page: Page) => recentTable(page).getByRole('link', { name: /^View/ })
const filtersSheet = (page: Page) => page.getByRole('dialog', { name: 'Filters' })
const openFilters = (page: Page) =>
  page.getByRole('button', { name: 'Filters', exact: true }).click()
const showResults = (page: Page) =>
  filtersSheet(page).getByRole('button', { name: 'Show results' }).click()

test('both flags on: a match logged with details, then edited, is found by its new platform and its season together', async ({
  page,
}) => {
  const { matches } = await member(page, { matchDetails: true, seasons: true })
  const choose = (group: string, name: string) =>
    page.getByRole('radiogroup', { name: group }).getByRole('radio', { name }).click()

  await page.getByRole('button', { name: "Don't know? Mark as Unknown" }).click()
  for (let i = 0; i < 2; i++) await gameButton(page, 'Win').click()
  await page.getByRole('button', { name: 'Add details (optional)' }).click()
  await choose('Platform', 'Magic Arena')
  await choose('Play context', 'Tournament')
  await choose('Play or draw (game 1)', 'On the draw')
  const saved = page.waitForResponse((r) => r.request().method() === 'POST')
  await page.getByRole('button', { name: 'Save match' }).click()
  matches.push(buildListedMatch(await (await saved).json()))
  await savedMessage(page).click()
  await expect(detailRows(page)).toHaveText(['Play or draw', 'Platform', 'Play context'])

  await page.getByRole('button', { name: 'Edit match' }).click()
  await page
    .getByRole('button', { name: 'Change details: Magic Arena, Tournament, On the draw' })
    .click()
  await choose('Platform', 'Magic Online')
  await choose('Play or draw (game 1)', 'Not set')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Changes saved')).toBeVisible()
  await expect(detailRows(page)).toHaveText(['Platform', 'Play context'])
  await expect(details(page)).toContainText('Magic Online')
  await expect(details(page)).toContainText('Tournament')

  await page.getByRole('link', { name: 'Results', exact: true }).click()
  await openFilters(page)
  await filtersSheet(page).getByRole('radio', { name: 'Modern' }).click()
  await expect(filtersSheet(page).getByLabel('Season')).toHaveValue(WINTER.id)
  await filtersSheet(page).getByLabel('Platform').selectOption('Magic Online')
  const asked = page.waitForRequest((r) => {
    const { pathname, searchParams } = new URL(r.url())
    return (
      endpointPath(pathname) === '/matches' &&
      searchParams.get('season') === WINTER.id &&
      searchParams.get('platform') === 'magic_online'
    )
  })
  await showResults(page)
  await asked
  await expect(page.getByText('Showing Modern · Winter · Magic Online')).toBeVisible()
  await expect(recentMatches(page)).toHaveCount(1)
  await expect(recentTable(page)).not.toContainText(/Magic Online|Tournament/)

  await openFilters(page)
  await filtersSheet(page).getByLabel('Platform').selectOption('Magic Arena')
  await showResults(page)
  await expect(page.getByText('Showing Modern · Winter · Magic Arena')).toBeVisible()
  await expect(recentMatches(page)).toHaveCount(0)
})

test('a match with nothing recorded has no details row, and only the Not set filters find it', async ({
  page,
}) => {
  await member(page, { matchDetails: true, seasons: true }, [ownMatch()])
  await page.goto('/results')
  await expect(recentMatches(page)).toHaveCount(1)
  await openFilters(page)
  await filtersSheet(page).getByLabel('Platform').selectOption('Paper')
  await showResults(page)
  await expect(page.getByText('Showing Paper')).toBeVisible()
  await expect(recentMatches(page)).toHaveCount(0)

  await openFilters(page)
  await filtersSheet(page).getByLabel('Platform').selectOption('Not set')
  await filtersSheet(page).getByLabel('Play context').selectOption('Not set')
  await showResults(page)
  await expect(page.getByText('Showing Platform not set · Play context not set')).toBeVisible()
  await recentMatches(page).click()
  await expect(details(page).getByRole('term').filter({ hasText: 'Deck' })).toBeVisible()
  await expect(detailRows(page)).toHaveCount(0)
})

test('both flags off: match detail, edit and Results show no match details or season controls', async ({
  page,
}) => {
  const recorded = ownMatch({ platform: 'paper', playContext: 'testing', playDraw: 'play' })
  await member(page, {}, [recorded])
  await page.goto(`/matches/${recorded.id}`)
  await expect(details(page).getByRole('term').filter({ hasText: 'Deck' })).toBeVisible()
  await expect(detailRows(page)).toHaveCount(0)

  await page.getByRole('button', { name: 'Edit match' }).click()
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeVisible()
  await expect(page.getByRole('button', { name: /details/i })).toHaveCount(0)

  await page.goto('/results')
  await expect(recentMatches(page)).toHaveCount(1)
  await openFilters(page)
  await filtersSheet(page).getByRole('radio', { name: 'Modern' }).click()
  await expect(filtersSheet(page).getByLabel('Saved deck')).toBeVisible()
  for (const name of [/season/i, /platform/i, /context/i]) {
    await expect(filtersSheet(page).getByLabel(name)).toHaveCount(0)
  }
})

test('a member sees the seasons and has no way to change them', async ({ page }) => {
  await member(page, { seasons: true })
  await page.goto(`/t/${E2E_TEAM_ID}/seasons`)
  await expect(page.getByRole('region', { name: 'Modern' }).getByRole('listitem')).toContainText(
    'Winter',
  )
  await expect(page.getByText('Only admins can add or change seasons.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Timezone' })).toContainText('America/Vancouver')
  await expect(page.getByRole('main').getByRole('button')).toHaveCount(0)
})

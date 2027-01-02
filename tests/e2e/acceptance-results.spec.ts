import { expect, test, type Page } from './fixtures'
import type { MatchupGroup } from '../../shared/contracts/reports'
import { CATALOG, E2E_TEAM_ID, ENERGY, signedInLogger, endpointPath } from './logger-stub'
import { buildListedMatch, buildMatchList } from '../builders/matches'
import {
  buildMatchupRow,
  buildMatchups,
  buildPlayerRow,
  buildPlayers,
  buildSummary,
} from '../builders/reports'

// M9 acceptance, results (PRODUCT_DESIGN §10 bullets 11–14). The server computes every number, so
// the builders use the server's own `summarizeRecord` and check the reports against the contracts;
// these tests check what the page shows.

const record = (wins: number, losses: number, draws: number) => ({ wins, losses, draws })
const SIX_THREE_ONE = record(6, 3, 1) // Wilson, 6 of 9: 0.3542–0.8794
const ONLY_DRAWS = record(0, 0, 2)

// Old Burn is archived: it is not in the bootstrap's deck list, but its matches still count.
const deckRows = [
  buildMatchupRow({
    group: {
      kind: 'deck',
      id: 'd9000000-0000-4000-8000-000000000001',
      name: 'Old Burn',
      format: 'modern',
    },
    ...record(2, 1, 0),
  }),
  buildMatchupRow({
    group: { kind: 'deck', id: ENERGY.id, name: ENERGY.name, format: 'modern' },
    ...record(4, 2, 1),
  }),
]
const AMULET = CATALOG.modern[1]!
const opponentRows = [
  buildMatchupRow({
    group: { kind: 'archetype', id: AMULET.id, displayName: AMULET.displayName, format: 'modern' },
    ...record(4, 2, 0),
  }),
  buildMatchupRow(record(2, 1, 1)),
]
const players = [
  { membershipId: '11111111-1111-4111-8111-111111111111', displayName: 'Sam', formerMember: false },
  { membershipId: '22222222-2222-4222-8222-222222222222', displayName: 'Alex', formerMember: true },
]

/** Opens Results with the reports stubbed; the logger stub still answers everything else. */
async function results(page: Page, summary: ReturnType<typeof record>, view: 'my' | 'team') {
  await signedInLogger(page)
  /** The `view` each summary request asked for, so a test can tell My from Team. */
  const summaryViews: string[] = []
  // Registered after the logger stub, so it is tried first; anything else falls back to it.
  await page.route('**/api/v1/**', (route) => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    const path = endpointPath(pathname)
    // Team view leaves out two teammate reports unless the switch is on (#422).
    const left = searchParams.get('view') === 'team' && !searchParams.has('includeTeammateGames')
    if (path === '/reports/summary') {
      summaryViews.push(searchParams.get('view') ?? 'my')
      return route.fulfill({
        json: buildSummary({ ...summary, excludedTeammateGames: left ? 2 : 0 }),
      })
    }
    if (path === '/reports/matchups') {
      const groupBy = searchParams.get('groupBy') as MatchupGroup
      const rows =
        groupBy === 'deck' ? deckRows : groupBy === 'opponentArchetype' ? opponentRows : []
      return route.fulfill({
        json: buildMatchups({ groupBy, rows, excludedTeammateGames: left ? 2 : 0 }),
      })
    }
    if (path === '/reports/players') {
      return route.fulfill({
        json: buildPlayers({
          rows: [
            buildPlayerRow({ player: players[0]!, ...summary }),
            buildPlayerRow({ player: players[1]!, ...record(1, 2, 0) }),
          ],
          excludedTeammateGames: left ? 2 : 0,
        }),
      })
    }
    if (path === '/matches' && request.method() === 'GET') {
      return route.fulfill({ json: buildMatchList() })
    }
    return route.fallback()
  })
  await page.goto(view === 'team' ? '/results?view=team' : '/results')
  await expect(page.getByRole('heading', { level: 1, name: 'Results' })).toBeVisible()
  const stat = page.locator('section').filter({
    has: page.getByRole('heading', { level: 2, name: /win rate/ }),
  })
  return { stat, summaryViews }
}

test('My results: win % excludes draws and shows total and decisive sample sizes', async ({
  page,
}) => {
  const { stat } = await results(page, SIX_THREE_ONE, 'my')
  await expect(stat.getByText('66.7%', { exact: true })).toBeVisible()
  await expect(stat.getByText('6–3–1', { exact: true })).toBeVisible()
  await expect(stat.getByText('10 matches')).toBeVisible()
  await expect(stat.getByText('9 decisive')).toBeVisible()
  await expect(
    stat.getByText('Win % = wins ÷ (wins + losses). Draws are not counted.'),
  ).toBeVisible()
})

test('no decisive matches: no win % and no interval (never 0%), record and total still shown', async ({
  page,
}) => {
  const { stat } = await results(page, ONLY_DRAWS, 'my')
  await expect(stat.getByText('No win % yet')).toBeVisible()
  await expect(stat.getByText('0–0–2', { exact: true })).toBeVisible()
  await expect(stat.getByText('2 matches')).toBeVisible()
  await expect(stat.getByText('0 decisive')).toBeVisible()
  // The help text (collapsed) explains "95% CI"; nothing on show may carry a percentage.
  await expect(stat.getByText(/\d%/).filter({ visible: true })).toHaveCount(0)
  await expect(stat.getByTitle('95% confidence interval')).toHaveCount(0)
})

for (const view of ['my', 'team'] as const) {
  test(`${view === 'my' ? 'My' : 'Team'} results summary shows the 95% Wilson interval from the API`, async ({
    page,
  }) => {
    const { stat, summaryViews } = await results(page, SIX_THREE_ONE, view)
    await expect(stat.getByText('66.7%', { exact: true })).toBeVisible()
    await expect(stat.getByTitle('95% confidence interval')).toHaveText('95% CI')
    await expect(stat.getByText('35.4% – 87.9%', { exact: true })).toBeVisible()
    await expect(stat.getByText('9 decisive')).toBeVisible()
    expect(summaryViews).toEqual([view])
  })
}

test('deck and matchup rows show no interval; the team player comparison does', async ({
  page,
}) => {
  await results(page, SIX_THREE_ONE, 'my')
  for (const name of ['By saved deck (my)', 'By opposing archetype (my)']) {
    const table = page.getByRole('region', { name })
    await expect(table.getByRole('row', { name: /^(Old Burn|Amulet Titan)/ })).toBeVisible()
    await expect(table.getByRole('columnheader', { name: /CI/ })).toHaveCount(0)
  }

  await page.getByRole('radio', { name: 'Team results' }).click()
  const opponents = page.getByRole('region', { name: 'By opposing archetype (team)' })
  await expect(opponents.getByRole('row', { name: /^Amulet Titan/ })).toBeVisible()
  await expect(opponents.getByRole('columnheader', { name: /CI/ })).toHaveCount(0)
  const sam = page
    .getByRole('region', { name: 'Players (team)' })
    .getByRole('row', { name: /^Sam/ })
  await expect(sam.getByRole('cell', { name: '35.4–87.9%' })).toBeVisible()
  await expect(sam.getByText('Former member')).toHaveCount(0)
})

test('Team results leave out games between teammates until the switch includes them', async ({
  page,
}) => {
  const { stat } = await results(page, SIX_THREE_ONE, 'team')
  await expect(stat.getByText('10 reports')).toBeVisible()
  await expect(stat.getByText('10 matches')).toHaveCount(0)
  const toggle = page.getByRole('switch', { name: 'Include games between teammates' })
  await expect(toggle).not.toBeChecked()
  await expect(toggle).toHaveAccessibleDescription(
    'Leaving out 2 reports of games between teammates.',
  )
  await expect(
    stat.getByText(
      'Counts player reports, not unique matches. Matches marked as against a teammate are left out; a match only one side marked still counts once.',
    ),
  ).toBeVisible()

  await toggle.focus()
  await page.keyboard.press('Space')
  await expect(page).toHaveURL(/includeTeammateGames=true/)
  await expect(toggle).toBeChecked()
  await expect(toggle).toHaveAccessibleDescription(
    'Including games between teammates. Each one can count twice, once from each side.',
  )
  await expect(
    stat.getByText(
      'Counts player reports, not unique matches. A match between two teammates can appear twice, once from each side.',
    ),
  ).toBeVisible()
  // No horizontal scroll at phone width.
  const overflow = await page.evaluate<number>(
    'document.documentElement.scrollWidth - document.documentElement.clientWidth',
  )
  expect(overflow).toBe(0)

  await page.reload()
  await expect(toggle).toBeChecked()
  await page.goBack()
  await expect(toggle).not.toBeChecked()
})

test('a team with only games between teammates is told so, and sees them once the switch is on (#744)', async ({
  page,
}) => {
  await signedInLogger(page)
  await page.route('**/api/v1/**', (route) => {
    const { pathname, searchParams } = new URL(route.request().url())
    const path = endpointPath(pathname)
    const on = searchParams.has('includeTeammateGames')
    const excludedTeammateGames = on ? 0 : 2
    if (path === '/reports/summary') {
      return route.fulfill({
        json: buildSummary({ ...(on && record(1, 1, 0)), excludedTeammateGames }),
      })
    }
    if (path === '/reports/matchups') {
      const groupBy = searchParams.get('groupBy') as MatchupGroup
      const rows = on ? [buildMatchupRow(record(1, 1, 0))] : []
      return route.fulfill({ json: buildMatchups({ groupBy, rows, excludedTeammateGames }) })
    }
    if (path === '/reports/players') {
      const rows = on ? players.map((player) => buildPlayerRow({ player, wins: 1 })) : []
      return route.fulfill({ json: buildPlayers({ rows, excludedTeammateGames }) })
    }
    if (path === '/matches') {
      const [sam, alex] = players.map(({ membershipId, displayName }) => ({
        membershipId,
        displayName,
      }))
      const items = [
        buildListedMatch({ reporter: sam!, opponentMember: alex! }),
        buildListedMatch({
          id: 'b1000000-0000-4000-8000-000000000002',
          isOwn: false,
          reporter: alex!,
          opponentMember: sam!,
        }),
      ]
      return route.fulfill({ json: buildMatchList({ items }) })
    }
    return route.fallback()
  })
  await page.goto('/results?view=team')

  const hint = page.getByText('Only games between teammates so far')
  const recent = page.getByRole('region', { name: 'Recent matches (team)' })
  await expect(hint).toBeVisible()
  await expect(page.getByText('No matches yet')).toHaveCount(0)
  await expect(recent.getByRole('row')).toHaveCount(3) // the header and both reports
  await expect(page.getByRole('region')).toHaveCount(1)

  const toggle = page.getByRole('switch', { name: 'Include games between teammates' })
  await toggle.focus()
  await page.keyboard.press('Space')
  await expect(page.getByText('2 reports', { exact: true })).toBeVisible()
  await expect(hint).toHaveCount(0)
  await expect(toggle).toBeFocused()
  await page.keyboard.press('Space')
  await expect(hint).toBeVisible()
  await expect(toggle).toBeFocused()
})

test('an archived deck and a removed member keep their historical results', async ({ page }) => {
  await results(page, SIX_THREE_ONE, 'my')
  const decks = page.getByRole('region', { name: 'By saved deck (my)' })
  const burn = decks.getByRole('row', { name: /^Old Burn/ })
  await expect(burn.getByRole('cell', { name: '2–1–0' })).toBeVisible()
  await expect(burn.getByRole('cell', { name: '66.7%' })).toBeVisible()

  await page.getByRole('radio', { name: 'Team results' }).click()
  const alex = page
    .getByRole('region', { name: 'Players (team)' })
    .getByRole('row', { name: /^Alex/ })
  await expect(alex.getByText('Former member')).toBeVisible()
  await expect(alex.getByRole('cell', { name: '1–2–0' })).toBeVisible()
  await expect(alex.getByRole('cell', { name: '33.3%' })).toBeVisible()
})

// #610: Try again goes away as the reload starts, so a second Enter lands on whatever took focus.
for (const held of [true, false]) {
  for (const recovers of [true, false]) {
    test(`filters: ${held ? 'holding' : 'pressing'} Enter ${held ? '' : 'twice '}on Try again keeps the chosen archetype when the retry ${recovers ? 'works' : 'fails'}`, async ({
      page,
    }) => {
      await results(page, SIX_THREE_ONE, 'my')
      let down = true
      let calls = 0
      await page.route('**/archetypes?format=pioneer', (route) => {
        calls++
        return down ? route.fulfill({ status: 500, json: {} }) : route.fallback()
      })
      await page.route('**/api/v1/teams/*/decks', (route) => route.fulfill({ json: { decks: [] } }))
      await page.getByRole('button', { name: /^Filters/ }).click()
      const filters = page.getByRole('dialog', { name: 'Filters' })
      await filters.getByRole('combobox', { name: 'Own archetype' }).fill('Boros')
      await expect(filters.getByRole('option', { name: /^Boros Energy/ })).toBeVisible()
      await page.keyboard.press('Enter')
      const chosen = filters.getByRole('group', { name: 'Own archetype' })
      await expect(chosen).toContainText('Boros Energy')

      const retry = filters.getByRole('button', { name: 'Try again' })
      await retry.focus()
      down = !recovers
      const before = calls
      // A second `down` without an `up` is the browser's auto-repeat.
      for (let i = 0; i < (held ? 8 : 2); i++) {
        await page.keyboard.down('Enter')
        if (!held) await page.keyboard.up('Enter')
        await page.waitForTimeout(60)
      }
      if (held) await page.keyboard.up('Enter')

      await expect(retry).toHaveCount(recovers ? 0 : 1)
      expect(calls).toBe(before + 1)
      await expect(chosen).toContainText('Boros Energy')
      await expect(filters.getByText('Choices only list')).toBeFocused()
      await expect(filters).toBeVisible()
    })
  }
}

test('Try again after a failed load opens Results with the filters in its address (#774)', async ({
  page,
}) => {
  await results(page, SIX_THREE_ONE, 'my')
  const bootstrap = '**/api/v1/teams/*/bootstrap'
  await page.route(bootstrap, (route) => route.fulfill({ status: 502, body: 'down' }))
  const address = `/t/${E2E_TEAM_ID}/results?view=team&format=modern`
  await page.goto(address)
  const retry = page.getByRole('button', { name: 'Try again' })
  await expect(retry).toBeVisible()

  await page.unroute(bootstrap)
  await retry.click()
  await expect(page.getByRole('radio', { name: 'Team results' })).toBeChecked()
  await expect(page.getByText('Showing Modern')).toBeVisible()
  await expect(page).toHaveURL(address)
})

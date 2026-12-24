import { adminArchetypeCatalogResponseSchema } from '../../shared/contracts/archetypes'
import { matchListResponseSchema } from '../../shared/contracts/matches'
import {
  matchupsResponseSchema,
  playersResponseSchema,
  summaryResponseSchema,
} from '../../shared/contracts/reports'
import { summarizeRecord } from '../../shared/domain/record-summary'
import { expect, test, type Page } from './fixtures'
import { CATALOG, ENERGY, TEAMMATE, endpointPath, signedInLogger } from './logger-stub'

// Every caption line is readable without swiping its table, on phones narrower than it (#561).

const summary = summarizeRecord({ wins: 6, losses: 3, draws: 1 })
const { total, decisive, winRate } = summary

/** Signs in as an admin, with one row in every table on Results and Admin → Archetypes. */
async function signedInWithTables(page: Page) {
  await signedInLogger(page, 'admin')
  // Registered after the logger stub, so it is tried first; anything else falls back to it.
  await page.route('**/api/v1/**', (route) => {
    const { pathname, searchParams } = new URL(route.request().url())
    const path = endpointPath(pathname)
    if (path === '/reports/summary') {
      return route.fulfill({
        json: summaryResponseSchema.parse({ ...summary, excludedTeammateGames: 0 }),
      })
    }
    if (path === '/reports/matchups') {
      const group = { kind: 'deck', id: ENERGY.id, name: ENERGY.name, format: 'modern' }
      return route.fulfill({
        json: matchupsResponseSchema.parse({
          groupBy: searchParams.get('groupBy'),
          rows: [{ group, wins: 6, losses: 3, draws: 1, total, decisive, winRate }],
          excludedTeammateGames: 0,
        }),
      })
    }
    if (path === '/reports/players') {
      return route.fulfill({
        json: playersResponseSchema.parse({
          rows: [{ player: { ...TEAMMATE, formerMember: false }, summary }],
          excludedTeammateGames: 0,
        }),
      })
    }
    if (path === '/matches') {
      return route.fulfill({
        json: matchListResponseSchema.parse({
          items: [
            {
              id: 'e1000000-0000-4000-8000-000000000001',
              reporter: TEAMMATE,
              deck: { id: ENERGY.id, name: ENERGY.name },
              format: 'modern',
              ownArchetype: ENERGY.archetype,
              opponent: { kind: 'unknown' },
              mode: 'games',
              games: ['W', 'W'],
              outcome: 'W',
              note: null,
              opponentMember: null,
              loggedAt: '2026-12-05T20:00:00.000Z',
              updatedAt: '2026-12-05T20:00:00.000Z',
              version: 1,
              isOwn: false,
            },
          ],
          nextCursor: null,
        }),
      })
    }
    if (path === '/archetypes' && searchParams.get('view') === 'admin') {
      return route.fulfill({
        json: adminArchetypeCatalogResponseSchema.parse({
          archetypes: CATALOG.modern.map(({ id, format, displayName }) => ({
            id,
            format,
            displayName,
            deckCount: 1,
            matchCount: 2,
            aliases: [],
          })),
        }),
      })
    }
    return route.fallback()
  })
}

for (const { name, path, region, tables } of [
  { name: 'Team results', path: '/results?view=team', region: 'Recent matches (team)', tables: 3 },
  { name: 'Admin archetypes', path: '/admin/archetypes', region: 'Modern archetypes', tables: 1 },
]) {
  for (const width of [320, 360, 390]) {
    test(`${name}: captions stay inside their card at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 })
      await signedInWithTables(page)
      await page.goto(path)
      const card = page.getByRole('region', { name: region })
      await expect(card.locator('tbody tr').first()).toBeVisible()
      // Each table loads on its own, so wait for them all before measuring.
      await expect(page.locator('caption')).toHaveCount(tables)

      // Ranges over the text nodes: an element's own box is as wide as the table, so it proves nothing.
      const pastCard = await page.evaluate<string[]>(`
        [...document.querySelectorAll('caption, caption *')].flatMap((el) => {
          const edge = el.closest('[role="region"]').getBoundingClientRect().right
          return [...el.childNodes].filter((node) => node.nodeType === 3).flatMap((text) => {
            const range = document.createRange()
            range.selectNodeContents(text)
            const right = Math.max(...[...range.getClientRects()].map((rect) => rect.right))
            return right > edge ? [text.data.trim() + ' ' + Math.round(right - edge) + 'px'] : []
          })
        })
      `)
      expect(pastCard).toEqual([])

      // The table still scrolls inside its card, and the page itself doesn't.
      expect(await card.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
      const overflow = await page.evaluate<number>(
        'document.documentElement.scrollWidth - document.documentElement.clientWidth',
      )
      expect(overflow).toBe(0)
    })
  }
}

import { bootstrapResponseSchema } from '../../shared/contracts/bootstrap'
import { teamsResponseSchema } from '../../shared/contracts/teams'
import { expect, test, type Page } from './fixtures'
import { CATALOG, E2E_TEAM_ID, ENERGY, ME, PHOENIX, endpointPath } from './logger-stub'

// Two teams the player belongs to; each sees only its own deck (MULTI_TEAM §8).
const TEAM_B = '00000000-0000-4000-8000-00000000e2e1'
const teams = {
  [E2E_TEAM_ID]: { name: 'Team Thursday', deck: ENERGY },
  [TEAM_B]: { name: 'Friday Testing', deck: PHOENIX },
}
const bootstrapFor = (teamId: keyof typeof teams) =>
  bootstrapResponseSchema.parse({
    viewer: { ...ME, role: 'member' },
    team: { name: teams[teamId].name },
    capabilities: { canInvite: false, canManageMembers: false, canManageArchetypes: false },
    formats: [
      { key: 'modern', label: 'Modern' },
      { key: 'pioneer', label: 'Pioneer' },
    ],
    decks: [teams[teamId].deck],
    rememberedDeckId: teams[teamId].deck.id,
    archetypes: [...CATALOG.modern, ...CATALOG.pioneer],
    flags: { example: false, multiTeam: false },
  })

/** Answers both teams' calls; team B's bootstrap waits until `releaseB` is called. */
async function twoTeams(page: Page) {
  let releaseB!: () => void
  const bReady = new Promise<void>((resolve) => (releaseB = resolve))
  await page.route('**/api/v1/**', async (route) => {
    const { pathname } = new URL(route.request().url())
    const path = endpointPath(pathname)
    if (path === '/teams') {
      return route.fulfill({
        json: teamsResponseSchema.parse({
          teams: Object.entries(teams).map(([teamId, t]) => ({
            teamId,
            name: t.name,
            role: 'member',
            displayName: ME.displayName,
          })),
          flags: { example: false, multiTeam: false },
        }),
      })
    }
    if (pathname === `/api/v1/teams/${E2E_TEAM_ID}/bootstrap`) {
      return route.fulfill({ json: bootstrapFor(E2E_TEAM_ID) })
    }
    if (pathname === `/api/v1/teams/${TEAM_B}/bootstrap`) {
      await bReady
      return route.fulfill({ json: bootstrapFor(TEAM_B) })
    }
    return route.fallback()
  })
  return { releaseB }
}

/** A client-side route change, as back/forward or the switcher (#456) make: no page load. */
const switchTo = (page: Page, path: string) =>
  // A string, since e2e specs compile without the DOM types.
  page.evaluate(
    `history.pushState(history.state, '', ${JSON.stringify(path)});
     dispatchEvent(new PopStateEvent('popstate', { state: history.state }))`,
  )

test("team A's data never renders under team B's URL", async ({ page }) => {
  const { releaseB } = await twoTeams(page)
  await page.goto('/')
  await expect(page).toHaveURL(`/t/${E2E_TEAM_ID}`)
  await expect(page.locator('#deck-value')).toContainText(ENERGY.name)

  await switchTo(page, `/t/${TEAM_B}`)
  // While team B loads, nothing of team A stays on screen.
  await expect(page.getByRole('status')).toContainText('Loading your team')
  await expect(page.getByText(ENERGY.name)).toHaveCount(0)

  releaseB()
  await expect(page.locator('#deck-value')).toContainText(PHOENIX.name)
  await expect(page.getByText(ENERGY.name)).toHaveCount(0)
  await expect(page.getByText('Team Thursday')).toHaveCount(0)
})

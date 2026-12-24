import { expect, test, type Page } from './fixtures'
import { adminArchetypeCatalogResponseSchema } from '../../shared/contracts/archetypes'
import type { Role } from '../../shared/contracts/bootstrap'
import { listDecksResponseSchema } from '../../shared/contracts/decks'
import { matchResponseSchema } from '../../shared/contracts/matches'
import {
  inviteListResponseSchema,
  memberListResponseSchema,
  type Invite,
} from '../../shared/contracts/team'
import {
  CATALOG,
  ENERGY,
  ME,
  chosenOpponent,
  opponentBox,
  options,
  signedInLogger,
  endpointPath,
} from './logger-stub'

// M9 acceptance, permissions (PRODUCT_DESIGN §10 bullets 9–10, §4's capability table). The server
// enforces every rule (backend integration tests); these tests check the UI offers only what the
// viewer's role allows. Responses are parsed with the shared contracts, so they can't drift.

const JO = { membershipId: '33333333-3333-4333-8333-333333333333', displayName: 'Jo' }
const ROLES: Role[] = ['member', 'team_sharer', 'admin']

const match = (n: number, isOwn: boolean) =>
  matchResponseSchema.parse({
    id: `e${n}000000-0000-4000-8000-000000000001`,
    reporter: isOwn ? ME : JO,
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
    isOwn,
  })
const OWN_MATCH = match(1, true)
const THEIR_MATCH = match(2, false)

const invite = (n: number, creator: typeof ME): Invite => ({
  id: `f${n}000000-0000-4000-8000-000000000001`,
  creator,
  status: 'active',
  expiresAt: null,
  createdAt: '2026-12-05T20:00:00.000Z',
  revokedAt: null,
})

/** Signs in as `role` and stubs the team's shared data; the logger stub answers the rest. */
async function signedInAs(page: Page, role: Role) {
  await signedInLogger(page, role)
  // Registered after the logger stub, so it is tried first; anything else falls back to it.
  await page.route('**/api/v1/**', (route) => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    const path = endpointPath(pathname)
    if (request.method() !== 'GET') return route.fallback()
    const found = [OWN_MATCH, THEIR_MATCH].find((m) => path === `/matches/${m.id}`)
    if (found) return route.fulfill({ json: found })
    if (path === '/decks') {
      return route.fulfill({
        json: listDecksResponseSchema.parse({
          decks: [
            { ...ENERGY, hasMatches: true, owner: { ...ME, formerMember: false }, matchCount: 3 },
            {
              ...ENERGY,
              id: 'd7000000-0000-4000-8000-000000000001',
              name: 'Jo Energy',
              owner: { ...JO, formerMember: false },
              matchCount: 5,
            },
          ],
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
    if (path === '/members') {
      return route.fulfill({
        json: memberListResponseSchema.parse({
          members: [
            { ...ME, role, status: 'active', removedAt: null, isSelf: true },
            { ...JO, role: 'member', status: 'active', removedAt: null, isSelf: false },
          ],
        }),
      })
    }
    if (path === '/invites') {
      // The server lists a team sharer only their own links; Jo's is here to check the client
      // never offers to revoke someone else's link even if one is listed.
      return route.fulfill({
        json: inviteListResponseSchema.parse({ invites: [invite(1, ME), invite(2, JO)] }),
      })
    }
    return route.fallback()
  })
}

const editMatch = (page: Page) => page.getByRole('button', { name: 'Edit match' })
const deleteMatch = (page: Page) => page.getByRole('button', { name: 'Delete match' })

// "Other players' data is read-only, including for admins" (PRODUCT_DESIGN §4).
for (const role of ['member', 'admin'] as const) {
  test(`${role}: a teammate's match is read-only; their own has edit and delete`, async ({
    page,
  }) => {
    await signedInAs(page, role)
    await page.goto(`/matches/${THEIR_MATCH.id}`)
    const details = page.getByRole('region', { name: 'Match details' })
    await expect(details).toContainText('Jo')
    await expect(details).toContainText('Boros Energy')
    await expect(editMatch(page)).toHaveCount(0)
    await expect(deleteMatch(page)).toHaveCount(0)

    await page.goto(`/matches/${OWN_MATCH.id}`)
    await expect(details).toContainText('You')
    await expect(editMatch(page)).toBeVisible()
    await expect(deleteMatch(page)).toBeVisible()
  })
}

test("teammates' decks are visible read-only; only the viewer's own decks can be edited", async ({
  page,
}) => {
  await signedInAs(page, 'member')
  await page.goto('/decks')
  const team = page.getByRole('region', { name: /^Team decks/ })
  await expect(team).toContainText('Jo Energy')
  await expect(team).toContainText('Jo')
  const theirs = team.getByRole('listitem').filter({ hasText: 'Jo Energy' })
  await expect(theirs).toHaveCount(1)
  await expect(theirs.getByRole('link')).toHaveCount(0)
  await expect(theirs.getByRole('button')).toHaveCount(0)
  await expect(page.getByRole('link', { name: /^Jo Energy .*Edit$/ })).toHaveCount(0)

  // Rename and archive live in the own deck's edit sheet.
  await page.getByRole('link', { name: new RegExp(`^${ENERGY.name} .*Edit$`) }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('textbox', { name: 'Deck name' })).toHaveValue(ENERGY.name)
  await expect(sheet.getByRole('button', { name: 'Archive deck' })).toBeVisible()
})

/** The Archetypes nav link; on a phone it sits in the More menu, so that opens first.
 * Waits for the shell's nav first: `isVisible()` doesn't wait, so before render it would skip More. */
async function archetypesNav(page: Page) {
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible()
  const more = page.getByRole('button', { name: /^More/ })
  if (await more.isVisible()) await more.click()
  return page.getByRole('link', { name: 'Archetypes' })
}

for (const role of ['member', 'team_sharer'] as const) {
  test(`${role}: no archetype rename or merge`, async ({ page }) => {
    await signedInAs(page, role)
    await page.goto('/admin/archetypes')
    await expect(page.getByText('Only admins can manage archetypes')).toBeVisible()
    await expect(page.getByRole('button', { name: /^(Rename|Merge) / })).toHaveCount(0)
    await expect(await archetypesNav(page)).toHaveCount(0)
  })
}

test('admin: rename and merge every archetype', async ({ page }) => {
  await signedInAs(page, 'admin')
  await page.goto('/admin/archetypes')
  await expect(await archetypesNav(page)).toBeVisible()
  for (const { displayName } of CATALOG.modern) {
    await expect(page.getByRole('button', { name: `Rename ${displayName}` })).toBeVisible()
    await expect(
      page.getByRole('button', { name: `Merge ${displayName} into another archetype` }),
    ).toBeVisible()
  }
})

test('member: can still create a missing archetype from the logger', async ({ page }) => {
  const { sent } = await signedInLogger(page, 'member')
  await opponentBox(page).fill('Goryo Reanimator')
  await options(page).filter({ hasText: 'Create “Goryo Reanimator”' }).click()
  await expect(chosenOpponent(page)).toContainText('Goryo Reanimator')
  expect(sent.archetypes).toEqual([{ format: 'modern', displayName: 'Goryo Reanimator' }])
})

const revoke = (page: Page, creator: string) =>
  page.getByRole('button', { name: new RegExp(`^Revoke invite link created by ${creator},`) })
const createInvite = (page: Page) => page.getByRole('button', { name: 'Create invite link' })
const roleControls = (page: Page) =>
  page.getByRole('button', { name: /^(Change role for|Remove) / })

test('member: no invite links, role assignment, or member removal', async ({ page }) => {
  await signedInAs(page, 'member')
  await page.goto('/team')
  await expect(page.getByRole('heading', { level: 2, name: /^Members/ })).toBeVisible()
  await expect(page.getByText('Only team sharers and admins can invite people.')).toBeVisible()
  await expect(createInvite(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Revoke/ })).toHaveCount(0)
  await expect(roleControls(page)).toHaveCount(0)
})

test('team sharer: creates invite links and revokes only their own; no role controls', async ({
  page,
}) => {
  await signedInAs(page, 'team_sharer')
  await page.goto('/team')
  await expect(page.getByRole('heading', { level: 2, name: /^Members/ })).toContainText('2 active')
  await expect(createInvite(page)).toBeVisible()
  await expect(revoke(page, 'You')).toBeVisible()
  await expect(page.getByText('Created by Jo')).toBeVisible()
  await expect(revoke(page, 'Jo')).toHaveCount(0)
  await expect(roleControls(page)).toHaveCount(0)

  await createInvite(page).click()
  await expect(page.getByRole('dialog', { name: 'Create invite link' })).toBeVisible()
})

test('admin: revokes any link, assigns roles, and removes members', async ({ page }) => {
  await signedInAs(page, 'admin')
  await page.goto('/team')
  await expect(createInvite(page)).toBeVisible()
  await expect(revoke(page, 'You')).toBeVisible()
  await expect(revoke(page, 'Jo')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Change role for Jo' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Remove Jo from the team' })).toBeVisible()
})

// Every role reaches the shared pages (PRODUCT_DESIGN §4: all active members view team data).
for (const role of ROLES) {
  test(`${role}: reads the team's decks and roster`, async ({ page }) => {
    await signedInAs(page, role)
    await page.goto('/decks')
    await expect(page.getByRole('region', { name: /^Team decks/ })).toContainText('Jo Energy')
    await page.goto('/team')
    await expect(page.getByRole('heading', { level: 2, name: /^Members/ })).toContainText(
      '2 active',
    )
  })
}

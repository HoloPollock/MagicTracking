import type { BrowserContext } from '@playwright/test'
import { listArchetypesResponseSchema } from '../../shared/contracts/archetypes'
import { type Role } from '../../shared/contracts/bootstrap'
import { listDecksResponseSchema } from '../../shared/contracts/decks'
import { createMatchRequestSchema } from '../../shared/contracts/matches'
import {
  createInviteResponseSchema,
  inviteListResponseSchema,
  memberListResponseSchema,
  memberSchema,
  updateMemberRequestSchema,
} from '../../shared/contracts/team'
import type { MatchupGroup, MatchupRow } from '../../shared/contracts/reports'
import { expect, test, type Page } from './fixtures'
import { E2E_TEAM_ID, ME, gameButton, opponentBox, options, savedMessage } from './logger-stub'
import { buildBootstrap } from '../builders/bootstrap'
import { buildListedMatch, buildMatch, buildMatchList } from '../builders/matches'
import {
  buildMatchupRow,
  buildMatchups,
  buildPlayerRow,
  buildPlayers,
  buildSummary,
} from '../builders/reports'
import { buildSeason, buildSeasonList } from '../builders/seasons'
import { buildTeam, buildTeams } from '../builders/teams'

// MULTI_TEAM §9 step 8: a player in two teams never sees, logs, invites, or
// administers across teams in the browser. Every team A name contains "Alpha" and every team B
// name "Bravo", so "the other team's names are absent" is one text check per page.

const id = (team: string, n: number) =>
  `00000000-0000-4000-8000-${team}${String(n).padStart(9, '0')}`

function team(teamId: string, key: 'a' | 'b', word: 'Alpha' | 'Bravo', role: Role) {
  const archetype = (n: number, name: string) => ({
    id: id(key + 'a0', n),
    format: 'modern' as const,
    displayName: `${word} ${name}`,
    canonicalId: id(key + 'a0', n),
  })
  const own = archetype(1, 'Energy')
  const opposing = archetype(2, 'Titan')
  const teammate = { membershipId: id(key + 'c0', 2), displayName: `${word} Teammate` }
  const deck = {
    id: id(key + 'd0', 1),
    name: `${word} Deck`,
    format: 'modern' as const,
    archetype: { id: own.id, displayName: own.displayName },
    owner: ME,
    archivedAt: null,
    hasMatches: true,
    version: 1,
  }
  const saved = buildMatch({
    id: id(key + 'e0', 1),
    reporter: ME,
    deck: { id: deck.id, name: deck.name },
    format: 'modern',
    ownArchetype: deck.archetype,
    opponent: { kind: 'known', archetype: { id: opposing.id, displayName: opposing.displayName } },
    games: ['W', 'W'],
    note: `${word} note`,
    opponentMember: teammate,
  })
  const match = buildListedMatch(saved)
  return {
    teamId,
    name: `${word} Club`,
    key,
    word,
    role,
    archetypes: [own, opposing],
    teammate,
    deck,
    saved,
    match,
  }
}
type Team = ReturnType<typeof team>
const A = team(E2E_TEAM_ID, 'a', 'Alpha', 'admin')
const B = team('00000000-0000-4000-8000-00000000e2e1', 'b', 'Bravo', 'member')
const record = { wins: 1, losses: 0, draws: 0 }

/** One recorded API call: the page that sent it, its method, path, and JSON body. */
type Call = { page: Page; method: string; pathname: string; body: unknown }

/**
 * Answers both teams' calls from the URL's `:teamId` alone, on the whole context so every tab is
 * stubbed, and records every `/api/v1` call. Anything unhandled goes to the fixtures' guard.
 */
async function twoTeamApi(context: BrowserContext) {
  const calls: Call[] = []
  // In the browser, each fetch is noted with the app's own URL at that moment: Playwright's
  // `frame.url()` lags behind a client-side route change. A string, as e2e has no DOM types.
  await context.addInitScript(`{
    const send = fetch
    window.__sent = []
    window.fetch = (input, init) => {
      __sent.push([location.pathname, String(input.url ?? input)])
      return send(input, init)
    }
  }`)
  await context.route('**/api/v1/**', (route) => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    const method = request.method()
    const body = request.postDataJSON() as unknown
    calls.push({ page: request.frame().page()!, method, pathname, body })
    if (pathname === '/api/v1/teams') {
      return route.fulfill({
        json: buildTeams({
          teams: [A, B].map((t) =>
            buildTeam({
              teamId: t.teamId,
              name: t.name,
              role: t.role,
              displayName: ME.displayName,
            }),
          ),
        }),
      })
    }
    const [, teamId, path] = /^\/api\/v1\/teams\/([^/]+)(\/.*)$/.exec(pathname) ?? []
    const t = [A, B].find((x) => x.teamId === teamId)
    if (!t) return route.fallback()
    const json = answer(t, method, path!, searchParams, body)
    if (json === undefined) return route.fallback()
    return json === null
      ? route.fulfill({ status: 204 })
      : route.fulfill({ status: method === 'POST' ? 201 : 200, json })
  })
  return calls
}

/** The stubbed server's answer for one team-scoped call: undefined if unhandled, null for 204. */
function answer(t: Team, method: string, path: string, query: URLSearchParams, body: unknown) {
  const route = `${method} ${path}`
  const members = [
    { ...ME, role: t.role, status: 'active', removedAt: null, isSelf: true },
    { ...t.teammate, role: 'member', status: 'active', removedAt: null, isSelf: false },
  ]
  switch (route) {
    case 'GET /bootstrap':
      return buildBootstrap({
        viewer: { ...ME, role: t.role },
        team: { name: t.name },
        formats: [{ key: 'modern', label: 'Modern' }],
        decks: [t.deck],
        rememberedDeckId: t.deck.id,
        archetypes: t.archetypes,
        flags: { seasons: true },
      })
    case 'GET /seasons':
      return buildSeasonList({
        seasons: [buildSeason({ id: id(t.key + 'b0', 1), name: `${t.word} Season` })],
      })
    case 'GET /archetypes':
      return listArchetypesResponseSchema.parse({ archetypes: t.archetypes })
    case 'GET /members':
      return memberListResponseSchema.parse({ members })
    case 'GET /invites':
      return inviteListResponseSchema.parse({ invites: [] })
    case 'POST /invites':
      return createInviteResponseSchema.parse({
        id: id(t.key + 'f0', 1),
        creator: ME,
        status: 'active',
        expiresAt: null,
        createdAt: '2026-12-05T20:00:00.000Z',
        revokedAt: null,
        token: 'x'.repeat(40),
      })
    case `PATCH /members/${t.teammate.membershipId}`:
      return memberSchema.parse({ ...members[1], ...updateMemberRequestSchema.parse(body) })
    case 'GET /decks':
      return listDecksResponseSchema.parse({
        decks: [{ ...t.deck, owner: { ...ME, formerMember: false }, matchCount: 1 }],
      })
    case 'GET /matches':
      return buildMatchList({ items: [t.match] })
    case `GET /matches/${t.match.id}`:
      return t.match
    case 'POST /matches':
      createMatchRequestSchema.parse(body)
      return t.saved
    case 'PUT /me/preferences':
    case 'PATCH /me/preferences':
      return null
    case 'GET /reports/summary':
      return buildSummary(record)
    case 'GET /reports/matchups': {
      const groupBy = query.get('groupBy') as MatchupGroup
      const opp = t.archetypes[1]!
      const group: MatchupRow['group'] =
        groupBy === 'deck'
          ? { kind: 'deck', id: t.deck.id, name: t.deck.name, format: 'modern' }
          : { kind: 'archetype', id: opp.id, displayName: opp.displayName, format: 'modern' }
      return buildMatchups({ groupBy, rows: [buildMatchupRow({ group, ...record })] })
    }
    case 'GET /reports/players':
      return buildPlayers({ rows: [buildPlayerRow({ player: t.teammate, ...record })] })
  }
  return undefined
}

/**
 * The page's team-scoped calls (all but `GET /teams`) sent while it was on `/t/<X>/…` to anywhere
 * but X's prefix, since its last load. Only for a page that stays on one team: mid-switch, a page
 * may refetch its own team after the URL has moved on (Back changes it before the router does).
 */
async function strays(page: Page) {
  const sent = (await page.evaluate('__sent')) as [string, string][]
  return sent
    .map(([at, url]) => [/^\/t\/([^/]+)/.exec(at)?.[1], new URL(url, 'http://x').pathname])
    .filter(([at, path]) => at && path !== '/api/v1/teams')
    .filter(([at, path]) => !path!.startsWith(`/api/v1/teams/${at}/`))
    .map(([at, path]) => `${path} from /t/${at}`)
}

const PAGES = [
  { path: '', heading: /^Log a match$/, shows: (t: Team) => t.deck.name },
  { path: '/results?view=team', heading: /^Results$/, shows: (t: Team) => t.teammate.displayName },
  { path: '/matches/', heading: /^Match details$/, shows: (t: Team) => t.match.note! },
  { path: '/decks', heading: /^Decks$/, shows: (t: Team) => t.deck.name },
  { path: '/team', heading: /^Members/, shows: (t: Team) => t.teammate.displayName },
  { path: '/seasons', heading: /^Seasons$/, shows: (t: Team) => `${t.word} Season` },
]

for (const [self, other] of [
  [A, B],
  [B, A],
] as const) {
  test(`${self.name}'s pages show only ${self.name}'s data and call only its routes`, async ({
    page,
    context,
  }) => {
    const calls = await twoTeamApi(context)
    for (const p of PAGES) {
      const suffix = p.path === '/matches/' ? `/matches/${self.match.id}` : p.path
      await page.goto(`/t/${self.teamId}${suffix}`)
      await expect(page.getByRole('heading', { name: p.heading })).toBeVisible()
      await expect(page.getByText(p.shows(self)).first()).toBeVisible()
      await expect(page.getByText(other.word), `${other.word} on ${suffix}`).toHaveCount(0)
    }
    const scoped = calls.filter((c) => c.pathname !== '/api/v1/teams')
    expect(scoped.length).toBeGreaterThan(PAGES.length)
    expect(scoped.filter((c) => !c.pathname.startsWith(`/api/v1/teams/${self.teamId}/`))).toEqual(
      [],
    )
  })
}

/** Logs a 2–0 win against the team's opposing archetype with the remembered deck. */
async function logMatch(page: Page, t: Team) {
  await opponentBox(page).click()
  await options(page).filter({ hasText: t.archetypes[1]!.displayName }).click()
  await gameButton(page, 'Win').click()
  await gameButton(page, 'Win').click()
  await page.getByRole('button', { name: 'Save match' }).click()
  await expect(savedMessage(page)).toBeVisible()
}

test('one tab per team: each tab logs to its own team, with its own deck', async ({ context }) => {
  const calls = await twoTeamApi(context)
  const pageA = await context.newPage()
  const pageB = await context.newPage()
  await pageA.goto(`/t/${A.teamId}`)
  await pageB.goto(`/t/${B.teamId}`)
  await expect(pageA.locator('#deck-value')).toContainText(A.deck.name)
  await expect(pageB.locator('#deck-value')).toContainText(B.deck.name)

  await logMatch(pageA, A)
  await logMatch(pageB, B)
  await logMatch(pageA, A)

  const saves = calls
    .filter((c) => c.method === 'POST' && c.pathname.endsWith('/matches'))
    .map((c) => {
      const { deckId, opponent } = createMatchRequestSchema.parse(c.body)
      const opponentId = opponent.kind === 'known' ? opponent.archetypeId : null
      return [c.page === pageA ? 'A' : 'B', c.pathname, deckId, opponentId]
    })
  const save = (t: Team) => [`/api/v1/teams/${t.teamId}/matches`, t.deck.id, t.archetypes[1]!.id]
  expect(saves).toEqual([
    ['A', ...save(A)],
    ['B', ...save(B)],
    ['A', ...save(A)],
  ])
  expect(await strays(pageA)).toEqual([])
  expect(await strays(pageB)).toEqual([])
})

test("invites and role changes go to the admin's team; a member's team has no admin controls", async ({
  page,
  context,
}) => {
  const calls = await twoTeamApi(context)
  await page.goto(`/t/${A.teamId}/team`)
  await page.getByRole('button', { name: 'Create invite link' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Create link' }).click()
  await expect(page.getByRole('dialog', { name: 'Invite link created' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: `Change role for ${A.teammate.displayName}` }).click()
  await page.getByRole('option', { name: /^Team sharer/ }).click()
  await page.getByRole('button', { name: 'Save role' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  const writes = calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.pathname}`)
  expect(writes).toEqual([
    `POST /api/v1/teams/${A.teamId}/invites`,
    `PATCH /api/v1/teams/${A.teamId}/members/${A.teammate.membershipId}`,
  ])

  await page.goto(`/t/${B.teamId}/team`)
  await expect(page.getByText(B.teammate.displayName).first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create invite link' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^(Change role for|Remove) / })).toHaveCount(0)
  const toB = calls.filter((c) => c.pathname.includes(B.teamId))
  expect(toB.filter((c) => c.method !== 'GET' || c.pathname.includes('/invites'))).toEqual([])
  expect(await strays(page)).toEqual([])
})

// The switcher keeps the page, so each page's own data must reload for the new team.
for (const [path, shown] of [
  ['', 'Deck'],
  ['/results', 'Titan'],
  ['/decks', 'Deck'],
  ['/team', 'Teammate'],
  ['/seasons', 'Season'],
]) {
  test(`switching teams on "${path || '/'}", then going back, shows only the team in the URL`, async ({
    page,
    context,
    isMobile,
  }) => {
    await twoTeamApi(context)
    await page.goto(`/t/${A.teamId}${path}`)
    await expect(
      page.getByText(`${A.word} ${shown}`).filter({ visible: true }).first(),
    ).toBeVisible()

    if (isMobile) await page.getByRole('button', { name: 'More' }).click()
    await page.getByRole('button', { name: `Current team ${A.name}` }).click()
    await page
      .getByRole('dialog', { name: 'Your teams' })
      .getByRole('link', { name: B.name })
      .click()
    await expect(page).toHaveURL(`/t/${B.teamId}${path}`)
    await expect(
      page.getByText(`${B.word} ${shown}`).filter({ visible: true }).first(),
    ).toBeVisible()
    await expect(page.getByText(A.word)).toHaveCount(0)

    await page.goBack()
    await expect(page).toHaveURL(`/t/${A.teamId}${path}`)
    await expect(
      page.getByText(`${A.word} ${shown}`).filter({ visible: true }).first(),
    ).toBeVisible()
    await expect(page.getByText(B.word)).toHaveCount(0)
  })
}

test('a team left with Back that answers "signed out" late keeps the first team and its draft (#775)', async ({
  page,
  context,
  isMobile,
}) => {
  await twoTeamApi(context)
  let answerB!: () => void
  const slow = new Promise<void>((resolve) => (answerB = resolve))
  await context.route(`**/api/v1/teams/${B.teamId}/bootstrap`, async (route) => {
    await slow
    await route.fulfill({
      status: 401,
      json: { error: { code: 'unauthenticated', message: 'x', requestId: 'e2e' } },
    })
  })
  await page.goto(`/t/${A.teamId}/results`)
  await page.getByRole('link', { name: 'Decks' }).click()
  await expect(page.getByRole('heading', { name: 'Decks', level: 1 })).toBeVisible()

  if (isMobile) await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('button', { name: `Current team ${A.name}` }).click()
  const asked = page.waitForRequest(`**/api/v1/teams/${B.teamId}/bootstrap`)
  await page.getByRole('dialog', { name: 'Your teams' }).getByRole('link', { name: B.name }).click()
  await asked
  await page.goBack()
  await expect(page.getByRole('heading', { name: 'Results', level: 1 })).toBeVisible()
  await page.getByRole('link', { name: 'Log', exact: true }).click()
  await gameButton(page, 'Win').click()
  await expect(page.getByRole('group', { name: 'Add game 2 result' })).toBeVisible()

  const answered = page.waitForResponse(`**/api/v1/teams/${B.teamId}/bootstrap`)
  answerB()
  await (await answered).finished()
  // The answer is handled a moment after it arrives; nothing on screen should change.
  await page.evaluate('new Promise((done) => setTimeout(done, 200))')
  await expect(page).toHaveURL(`/t/${A.teamId}`)
  await expect(page.locator('#deck-value')).toContainText(A.deck.name)
  await expect(page.getByRole('group', { name: 'Add game 2 result' })).toBeVisible()
})

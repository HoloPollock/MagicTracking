import { expect, type Page } from './fixtures'
import {
  createArchetypeRequestSchema,
  createArchetypeResponseSchema,
} from '../../shared/contracts/archetypes'
import { preferencesRequestSchema, type Role } from '../../shared/contracts/bootstrap'
import type { Deck } from '../../shared/contracts/decks'
import { createMatchRequestSchema } from '../../shared/contracts/matches'
import { memberListResponseSchema } from '../../shared/contracts/team'
import { buildBootstrap, type FlagOverrides } from '../builders/bootstrap'
import { buildMatch } from '../builders/matches'
import { buildTeam, buildTeams } from '../builders/teams'

/** An API pathname without `/api/v1` and the `/teams/:teamId` prefix (MULTI_TEAM §8). */
export const endpointPath = (pathname: string) =>
  pathname.replace(/^\/api\/v1(?:\/teams\/[^/]+(?=\/))?/, '')

/** The one team the stubbed player belongs to; `/` lands on `/t/<it>`. */
export const E2E_TEAM_ID = '00000000-0000-4000-8000-00000000e2e0'

// A signed-in member's logger with the API stubbed: previews have no real sign-in
// (docs/LEARNINGS.md), so the M9 acceptance specs test the shipped app's client side. Stubs and
// request bodies are parsed with the shared contracts, so they can't drift from the server's.

export const ME = { membershipId: '11111111-1111-4111-8111-111111111111', displayName: 'Sam' }
type Format = 'modern' | 'pioneer'
export const archetype = (n: number, format: Format, displayName: string) => {
  const id = `a${n}000000-0000-4000-8000-000000000001`
  return { id, format, displayName, canonicalId: id }
}
export const CATALOG = {
  modern: [archetype(1, 'modern', 'Boros Energy'), archetype(2, 'modern', 'Amulet Titan')],
  pioneer: [archetype(3, 'pioneer', 'Rakdos Midrange'), archetype(4, 'pioneer', 'Izzet Phoenix')],
}
const deck = (n: number, name: string, own: (typeof CATALOG)[Format][number]) => ({
  id: `d${n}000000-0000-4000-8000-000000000001`,
  name,
  format: own.format,
  archetype: { id: own.id, displayName: own.displayName },
  owner: ME,
  archivedAt: null,
  hasMatches: false,
  version: 1,
})
/** The roster: the viewer, two active teammates, and one who has left. */
export const TEAMMATE = {
  membershipId: '22222222-2222-4222-8222-222222222222',
  displayName: 'Priya',
}
const ROSTER = memberListResponseSchema.parse({
  members: [
    { ...ME, role: 'member', status: 'active', removedAt: null, isSelf: true },
    { ...TEAMMATE, role: 'member', status: 'active', removedAt: null, isSelf: false },
    {
      membershipId: '33333333-3333-4333-8333-333333333333',
      displayName: 'Alex',
      role: 'member',
      status: 'active',
      removedAt: null,
      isSelf: false,
    },
    {
      membershipId: '44444444-4444-4444-8444-444444444444',
      displayName: 'Jordan',
      role: 'member',
      status: 'removed',
      removedAt: '2026-12-01T00:00:00.000Z',
      isSelf: false,
    },
  ],
})
export const ENERGY = deck(1, 'My Energy', CATALOG.modern[0]!)
export const PHOENIX = deck(2, 'Phoenix', CATALOG.pioneer[1]!)

type Body = Record<string, unknown>

/** `GET /teams`: the stubbed player's one team, or none (a signed-in non-member). */
export const teamsList = (
  role: Role | null = 'member',
  flags: FlagOverrides = {},
  displayName = ME.displayName,
) =>
  buildTeams({
    teams: role
      ? [buildTeam({ teamId: E2E_TEAM_ID, name: 'Team Thursday', role, displayName })]
      : [],
    flags,
  })

/**
 * Stubs every API call a signed-in player's logger makes, and records what was sent. Flags are off
 * unless `flags` turns them on. The last of `decks` is the remembered one.
 */
export async function signedInLogger(
  page: Page,
  role: Role = 'member',
  flags: FlagOverrides = {},
  decks: Deck[] = [PHOENIX, ENERGY],
) {
  const sent = { matches: [] as Body[], archetypes: [] as Body[], preferences: [] as Body[] }
  /** Set to make the next `POST /matches` fail: a 503, or a dropped connection. */
  const next = { matchFailure: null as 'server' | 'abort' | null }
  const catalog = { modern: [...CATALOG.modern], pioneer: [...CATALOG.pioneer] }
  await page.route('**/api/v1/**', (route) => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    const path = endpointPath(pathname)
    const body = (request.postDataJSON() ?? {}) as Body
    if (path === '/teams') return route.fulfill({ json: teamsList(role, flags) })
    if (path === '/bootstrap') {
      return route.fulfill({
        json: buildBootstrap({
          viewer: { ...ME, role },
          team: { name: 'Team Thursday' },
          formats: [
            { key: 'modern', label: 'Modern' },
            { key: 'pioneer', label: 'Pioneer' },
            { key: 'standard', label: 'Standard' },
          ],
          decks,
          rememberedDeckId: decks.at(-1)!.id,
          archetypes: catalog.modern,
          flags,
        }),
      })
    }
    if (path === '/archetypes' && request.method() === 'GET') {
      return route.fulfill({
        json: { archetypes: catalog[searchParams.get('format') as Format] ?? [] },
      })
    }
    if (path === '/archetypes') {
      createArchetypeRequestSchema.parse(body)
      sent.archetypes.push(body)
      const created = archetype(9, body.format as Format, String(body.displayName))
      catalog[created.format].push(created)
      return route.fulfill({
        status: 201,
        json: createArchetypeResponseSchema.parse({ archetype: created, created: true }),
      })
    }
    if (path === '/members') return route.fulfill({ json: ROSTER })
    if (path === '/me/preferences') {
      sent.preferences.push(preferencesRequestSchema.parse(body))
      return route.fulfill({ status: 204 })
    }
    if (path === '/matches' && request.method() === 'POST') {
      // Strict: a client-sent player, team, format or time would fail here.
      const { platform, playContext, playDraw } = createMatchRequestSchema.parse(body)
      sent.matches.push(body)
      const failure = next.matchFailure
      next.matchFailure = null
      if (failure === 'abort') return route.abort('connectionreset')
      if (failure === 'server') {
        return route.fulfill({
          status: 503,
          json: { error: { code: 'unavailable', message: 'x', requestId: 'r' } },
        })
      }
      const played = decks.find((d) => d.id === body.deckId)!
      const teammate = ROSTER.members.find((m) => m.membershipId === body.opponentMember)
      const opponent = body.opponent as { kind: 'known'; archetypeId: string } | { kind: 'unknown' }
      const result = body.result as
        | { mode: 'games'; games: ('W' | 'L' | 'D')[] }
        | { mode: 'match_only'; outcome: 'W' | 'L' | 'D' }
      const games = result.mode === 'games' ? result.games : []
      const wins = games.filter((g) => g === 'W').length - games.filter((g) => g === 'L').length
      const opposing = Object.values(catalog)
        .flat()
        .find((a) => opponent.kind === 'known' && a.id === opponent.archetypeId)
      return route.fulfill({
        status: 201,
        json: buildMatch({
          id: 'e1000000-0000-4000-8000-000000000001',
          reporter: ME,
          deck: { id: played.id, name: played.name },
          format: played.format,
          ownArchetype: played.archetype,
          opponent: opposing
            ? { kind: 'known', archetype: { id: opposing.id, displayName: opposing.displayName } }
            : { kind: 'unknown' },
          mode: result.mode,
          games,
          outcome:
            result.mode === 'match_only' ? result.outcome : wins > 0 ? 'W' : wins < 0 ? 'L' : 'D',
          note: (body.note as string | undefined) ?? null,
          platform: platform ?? null,
          playContext: playContext ?? null,
          playDraw: playDraw ?? null,
          opponentMember: teammate
            ? { membershipId: teammate.membershipId, displayName: teammate.displayName }
            : null,
        }),
      })
    }
    // Anything else goes to the unstubbed-API guard (fixtures.ts), which fails the test.
    return route.fallback()
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Log a match' })).toBeVisible()
  return { sent, next }
}

export const deckButton = (page: Page) => page.getByRole('button', { name: /^Your deck/ })
export const opponentBox = (page: Page) =>
  page.getByRole('combobox', { name: 'Opponent archetype' })
/** Once chosen, the opponent shows as a group with the archetype's name and a Clear button. */
export const chosenOpponent = (page: Page) =>
  page.getByRole('group', { name: 'Opponent archetype' })
export const options = (page: Page) =>
  page.getByRole('listbox', { name: /archetypes$/ }).getByRole('option')
export const gameButton = (page: Page, result: 'Win' | 'Loss' | 'Draw') =>
  page.getByRole('group', { name: /^Add game \d+ result$/ }).getByRole('button', { name: result })
/** Waits for the server-confirmed success message (the logger shows none before it). */
export const savedMessage = (page: Page) => page.getByRole('link', { name: 'View match' })

/** Opens New deck and fills it in, ready for Create deck. */
export async function fillNewDeck(page: Page) {
  await page.goto('/decks?new=1')
  const sheet = page.getByRole('dialog', { name: 'New deck' })
  await sheet.getByLabel('Deck name').fill('Friday Energy')
  await sheet.getByRole('radio', { name: 'Modern' }).click()
  await sheet.getByRole('combobox').fill('boros')
  await options(page).filter({ hasText: 'Boros Energy' }).first().click()
  return sheet
}

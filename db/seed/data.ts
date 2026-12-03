/*
 * Synthetic seed data for dev and preview databases (#102). Every name is obviously fake, auth
 * identities follow BACKEND_ARCHITECTURE §6 (`<provider>-<subject>@users.invalid`, no hashed real
 * email), and fixed IDs make the seed idempotent.
 */

/** Fixed, readable UUIDs: `5eed0000-0000-4000-8000-<kind><n>`. */
const id = (kind: number, n: number) =>
  `5eed0000-0000-4000-8000-${String(kind).padStart(4, '0')}${String(n).padStart(8, '0')}`

export const TEAM = { id: id(1, 1), name: 'Test Team (seed)' }

export type SeedPlayer = {
  key: string
  membershipId: string
  userId: string
  displayName: string
  role: 'member' | 'team_sharer' | 'admin'
  removed: boolean
}

const player = (
  n: number,
  letter: string,
  role: SeedPlayer['role'],
  removed = false,
): SeedPlayer => ({
  key: letter,
  membershipId: id(2, n),
  userId: `seed-user-${letter.toLowerCase()}`,
  displayName: `Test Player ${letter}`,
  role,
  removed,
})

export const PLAYERS: SeedPlayer[] = [
  player(1, 'A', 'admin'),
  player(2, 'B', 'team_sharer'),
  player(3, 'C', 'member'),
  player(4, 'D', 'member'),
  player(5, 'E', 'member', true),
]

export type SeedArchetype = {
  key: string
  id: string
  format: string
  name: string
  canonical: string
}

const archetype = (n: number, key: string, format: string, name: string, canonical = key) => ({
  key,
  id: id(3, n),
  format,
  name,
  canonical,
})

/** `mono-red` is a merged alias of `burn`: it keeps its row and reports as Burn. */
export const ARCHETYPES: SeedArchetype[] = [
  archetype(1, 'burn', 'modern', 'Burn'),
  archetype(2, 'mono-red', 'modern', 'Mono Red Burn', 'burn'),
  archetype(3, 'murktide', 'modern', 'Murktide'),
  archetype(4, 'rakdos-modern', 'modern', 'Rakdos Midrange'),
  archetype(5, 'rakdos-pioneer', 'pioneer', 'Rakdos Midrange'),
  archetype(6, 'mono-green', 'pioneer', 'Mono Green'),
  archetype(7, 'domain', 'standard', 'Domain Ramp'),
  archetype(8, 'esper', 'standard', 'Esper Midrange'),
]

export type SeedDeck = {
  key: string
  id: string
  owner: string
  name: string
  archetype: string
  archived: boolean
}

const deck = (
  n: number,
  key: string,
  owner: string,
  name: string,
  archetypeKey: string,
  archived = false,
) => ({
  key,
  id: id(4, n),
  owner,
  name,
  archetype: archetypeKey,
  archived,
})

export const DECKS: SeedDeck[] = [
  deck(1, 'a-burn', 'A', 'Boros Burn (seed)', 'burn'),
  deck(2, 'a-murktide', 'A', 'Old Murktide (seed)', 'murktide', true),
  deck(3, 'b-rakdos', 'B', 'Pioneer Rakdos (seed)', 'rakdos-pioneer'),
  deck(4, 'c-domain', 'C', 'Domain Ramp (seed)', 'domain'),
  deck(5, 'd-mono-red', 'D', 'Mono Red (seed)', 'mono-red'),
  deck(6, 'e-esper', 'E', 'Esper (seed)', 'esper'),
]

export type SeedMatch = {
  id: string
  player: string
  deck: string
  /** Opponent archetype key, or null for Unknown. */
  opponent: string | null
  result:
    | { mode: 'games'; games: ('W' | 'L' | 'D')[]; drawConfirmed?: boolean }
    | { mode: 'match_only'; outcome: 'W' | 'L' | 'D' }
}

const m = (
  n: number,
  playerKey: string,
  deckKey: string,
  opponent: string | null,
  result: SeedMatch['result'],
) => ({
  id: id(5, n),
  player: playerKey,
  deck: deckKey,
  opponent,
  result,
})
const games = (...g: ('W' | 'L' | 'D')[]) => ({ mode: 'games' as const, games: g })
const only = (outcome: 'W' | 'L' | 'D') => ({ mode: 'match_only' as const, outcome })

export const MATCHES: SeedMatch[] = [
  // A: ordered games, a 1–0 win, draws extending past three, Unknown, and the archived deck.
  m(1, 'A', 'a-burn', 'rakdos-modern', games('W', 'W')),
  m(2, 'A', 'a-burn', 'murktide', games('L', 'W', 'L')),
  m(3, 'A', 'a-burn', 'rakdos-modern', games('W', 'D', 'L', 'D', 'W')),
  m(4, 'A', 'a-burn', null, games('W')),
  m(5, 'A', 'a-murktide', 'burn', games('W', 'L', 'W')),
  // B: a confirmed match draw from tied games, match-only results.
  m(6, 'B', 'b-rakdos', 'mono-green', { mode: 'games', games: ['W', 'L'], drawConfirmed: true }),
  m(7, 'B', 'b-rakdos', 'mono-green', only('W')),
  m(8, 'B', 'b-rakdos', null, only('L')),
  m(9, 'B', 'b-rakdos', 'mono-green', games('L', 'L')),
  // C: only draws, so no decisive matches and no estimate.
  m(10, 'C', 'c-domain', 'esper', { mode: 'games', games: ['D'], drawConfirmed: true }),
  m(11, 'C', 'c-domain', null, only('D')),
  // D: plays the merged alias archetype.
  m(12, 'D', 'd-mono-red', 'murktide', games('W', 'D', 'W')),
  m(13, 'D', 'd-mono-red', 'burn', games('L', 'W', 'W')),
  // E: removed member; history stays in reports.
  m(14, 'E', 'e-esper', 'domain', games('W', 'L', 'L')),
  m(15, 'E', 'e-esper', 'domain', only('D')),
]

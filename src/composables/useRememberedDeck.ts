import type { DeepReadonly } from 'vue'
import { z } from 'zod'
import type { BootstrapResponse, PreferencesRequest } from '../../shared/contracts/bootstrap'
import type { Deck } from '../../shared/contracts/decks'
import { apiRequest, teamPath } from '../lib/api'
import { localStore } from '../lib/storage'
import { onClearPrivateState } from './useSession'

const PREFIX = 'mt:last-deck:'
// The membership id is per user and team, so another account or team never reuses it.
type Boot = DeepReadonly<BootstrapResponse>
const keyFor = (bootstrap: Boot) => PREFIX + bootstrap.viewer.membershipId

/** The remembered deck is a private value: forget it with the rest on sign-out or lost access. */
onClearPrivateState(() => localStore.removeByPrefix(PREFIX))

export type InitialDeck =
  | { deck: Deck; reason: 'remembered' }
  /** A deck was remembered but is archived, deleted, or not ours: ask, never substitute. */
  | { deck: null; reason: 'unavailable' }
  | { deck: null; reason: 'none' }

/**
 * The deck to preselect (FRONTEND_ARCHITECTURE §5 "Remembering the deck"): the server preference,
 * else the local copy, reconciled against the viewer's current active decks.
 */
export function initialDeck(bootstrap: Boot): InitialDeck {
  const id = bootstrap.rememberedDeckId ?? localStore.get(keyFor(bootstrap))
  if (!id) return { deck: null, reason: 'none' }
  const deck = bootstrap.decks.find((d) => d.id === id && d.archivedAt === null)
  return deck ? { deck, reason: 'remembered' } : { deck: null, reason: 'unavailable' }
}

/** Remembers the chosen deck locally at once, and on the server without blocking anything. */
export function rememberDeck(bootstrap: Boot, deckId: string) {
  localStore.set(keyFor(bootstrap), deckId)
  // shortcut: response schema not in the contracts yet (asked on #94); any 2xx is fine.
  void apiRequest(teamPath('/me/preferences'), {
    method: 'PATCH',
    body: { lastDeckId: deckId } satisfies PreferencesRequest,
    schema: z.unknown(),
  }).catch(() => undefined) // a lost preference only means picking the deck once more
}

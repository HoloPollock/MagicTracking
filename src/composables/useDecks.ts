import { computed, onScopeDispose, ref, shallowRef } from 'vue'
import { z } from 'zod'
import {
  deckSchema,
  listDecksResponseSchema,
  type CreateDeckRequest,
  type Deck,
  type EditDeckRequest,
  type TeamDeck,
} from '../../shared/contracts/decks'
import { ApiError, apiRequest, teamPath } from '../lib/api'

const LOAD_TIMEOUT_MS = 15_000

export type WriteResult = { ok: true; deck?: Deck } | { ok: false; error: ApiError }

/**
 * The decks page's one data owner (FRONTEND_ARCHITECTURE §4): the team's decks grouped for the
 * page, and every write followed by a refresh. Page-scoped; nothing is cached across pages.
 */
export function useDecks(viewerMembershipId: () => string) {
  const decks = shallowRef<TeamDeck[]>([])
  const status = ref<'loading' | 'ready' | 'failed'>('loading')
  /** Set when a write was based on an old version (409 `stale_edit`): the page offers a reload. */
  const stale = ref(false)
  let current: AbortController | null = null

  const mine = (d: TeamDeck) => d.owner.membershipId === viewerMembershipId()
  const own = computed(() => decks.value.filter((d) => mine(d) && d.archivedAt === null))
  const ownArchived = computed(() => decks.value.filter((d) => mine(d) && d.archivedAt !== null))
  // Teammates' archived decks are not shown (mockup 30).
  const team = computed(() => decks.value.filter((d) => !mine(d) && d.archivedAt === null))

  onScopeDispose(() => current?.abort())

  /**
   * Loads the list; a newer load cancels an older one so a slow answer can't overwrite it.
   * Once a list is showing, a failed refresh keeps it rather than replacing it with the error.
   */
  async function load() {
    current?.abort()
    const controller = (current = new AbortController())
    try {
      const res = await apiRequest(teamPath('/decks'), {
        schema: listDecksResponseSchema,
        signal: controller.signal,
        timeoutMs: LOAD_TIMEOUT_MS,
      })
      decks.value = res.decks
      status.value = 'ready'
      stale.value = false
    } catch (error) {
      if (controller.signal.aborted) return
      if (!(error instanceof ApiError)) throw error
      if (status.value !== 'ready') status.value = 'failed'
    }
  }

  async function write(run: () => Promise<Deck | undefined>): Promise<WriteResult> {
    try {
      const deck = await run()
      await load()
      return deck ? { ok: true, deck } : { ok: true }
    } catch (error) {
      if (!(error instanceof ApiError)) throw error
      if (error.code === 'stale_edit') stale.value = true
      return { ok: false, error }
    }
  }

  const create = (body: CreateDeckRequest) =>
    write(() => apiRequest(teamPath('/decks'), { method: 'POST', body, schema: deckSchema }))
  const edit = (deck: Pick<Deck, 'id'>, body: EditDeckRequest) =>
    write(() =>
      apiRequest(teamPath(`/decks/${deck.id}`), { method: 'PATCH', body, schema: deckSchema }),
    )
  const setArchived = (deck: Pick<Deck, 'id' | 'version'>, archived: boolean) =>
    write(() =>
      apiRequest(teamPath(`/decks/${deck.id}`), {
        method: 'PATCH',
        body: { archived, version: deck.version },
        schema: deckSchema,
      }),
    )
  /** A deck with matches is refused (409, field `id` code `deck_has_matches`): archive instead. */
  const remove = (deck: Pick<Deck, 'id'>) =>
    write(async () => {
      await apiRequest(teamPath(`/decks/${deck.id}`), { method: 'DELETE', schema: z.undefined() })
      return undefined
    })

  return { decks, status, stale, own, ownArchived, team, load, create, edit, setArchived, remove }
}

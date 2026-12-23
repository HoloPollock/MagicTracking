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
import { ApiError, apiRequest, mayHaveSaved, teamPath } from '../lib/api'
import { SAVE_TIMEOUT_MS } from './useMatchDraft'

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
  /**
   * Set when a write got no usable answer, so it may have saved, or may still. Load the list right
   * before sending a create while this is set: the server would accept a second deck of that name.
   * Holds the latest reason, including a failed list load since, for the sheet to show.
   * Never cleared: no answer to another write, and no list, proves that a late save won't follow.
   */
  const unanswered = shallowRef<ApiError | null>(null)
  let current: AbortController | null = null
  let latest: Promise<boolean>

  const mine = (d: TeamDeck) => d.owner.membershipId === viewerMembershipId()
  const own = computed(() => decks.value.filter((d) => mine(d) && d.archivedAt === null))
  const ownArchived = computed(() => decks.value.filter((d) => mine(d) && d.archivedAt !== null))
  // Teammates' archived decks are not shown (mockup 30).
  const team = computed(() => decks.value.filter((d) => !mine(d) && d.archivedAt === null))

  onScopeDispose(() => current?.abort())

  /**
   * Loads the list; a newer load cancels an older one so a slow answer can't overwrite it.
   * Once a list is showing, a failed refresh keeps it rather than replacing it with the error.
   * Resolves to whether the list is now current; a cancelled load answers with the newer one's result.
   */
  function load(): Promise<boolean> {
    current?.abort()
    current = new AbortController()
    return (latest = read(current))
  }

  async function read(controller: AbortController): Promise<boolean> {
    try {
      const res = await apiRequest(teamPath('/decks'), {
        schema: listDecksResponseSchema,
        signal: controller.signal,
        timeoutMs: LOAD_TIMEOUT_MS,
      })
      decks.value = res.decks
      status.value = 'ready'
      stale.value = false
      return true
    } catch (error) {
      if (controller.signal.aborted) return controller !== current && latest
      if (!(error instanceof ApiError)) throw error
      if (status.value !== 'ready') status.value = 'failed'
      if (unanswered.value) unanswered.value = error
      return false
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
      if (mayHaveSaved(error)) {
        unanswered.value = error
        void load()
      }
      return { ok: false, error }
    }
  }

  /** The last create that failed: the same contents again reuse its key, so the server makes one deck. */
  let submission: { payload: string; id: string } | null = null
  async function create(body: Omit<CreateDeckRequest, 'idempotencyKey'>) {
    const payload = JSON.stringify(body)
    const retry = submission?.payload === payload ? submission : null
    const send = () => {
      submission = { payload, id: crypto.randomUUID() }
      return post(body, submission.id)
    }
    const res = await write(async () => {
      if (!retry) return send()
      const deck = await post(body, retry.id).catch((error: unknown) => {
        if (error instanceof ApiError && error.code === 'not_found') return null
        throw error
      })
      // The first try did save, and that deck has since been deleted or renamed: this is a new one.
      return deck?.name === body.name ? deck : send()
    })
    if (res.ok) submission = null
    return res
  }
  const post = (body: CreateDeckRequest, idempotencyKey: string) =>
    apiRequest(teamPath('/decks'), {
      method: 'POST',
      body: { ...body, idempotencyKey },
      schema: deckSchema,
      timeoutMs: SAVE_TIMEOUT_MS,
    })
  const edit = (deck: Pick<Deck, 'id'>, body: EditDeckRequest) =>
    write(() =>
      apiRequest(teamPath(`/decks/${deck.id}`), {
        method: 'PATCH',
        body,
        schema: deckSchema,
        timeoutMs: SAVE_TIMEOUT_MS,
      }),
    )
  const setArchived = (deck: Pick<Deck, 'id' | 'version'>, archived: boolean) =>
    write(() =>
      apiRequest(teamPath(`/decks/${deck.id}`), {
        method: 'PATCH',
        body: { archived, version: deck.version },
        schema: deckSchema,
        timeoutMs: SAVE_TIMEOUT_MS,
      }),
    )
  /** A deck with matches is refused (409, field `id` code `deck_has_matches`): archive instead. */
  const remove = (deck: Pick<Deck, 'id'>) =>
    write(async () => {
      await apiRequest(teamPath(`/decks/${deck.id}`), {
        method: 'DELETE',
        schema: z.undefined(),
        timeoutMs: SAVE_TIMEOUT_MS,
      })
      return undefined
    })

  return {
    decks,
    status,
    stale,
    unanswered,
    own,
    ownArchived,
    team,
    load,
    create,
    edit,
    setArchived,
    remove,
  }
}

import { onScopeDispose, ref, shallowRef, watch } from 'vue'
import { z } from 'zod'
import { matchResponseSchema, type ListedMatch } from '../../shared/contracts/matches'
import { ApiError, apiRequest, teamPath } from '../lib/api'
import { LOAD_TIMEOUT_MS } from './useResults'

/** The "Match deleted" text for Results to show once, then forget (mockup 71). */
let deletedNotice: string | null = null
export function takeDeletedNotice() {
  const text = deletedNotice
  deletedNotice = null
  return text
}

/**
 * One match for `/matches/:id` (mockup 71). A 404 is `not_found`, the same for a deleted match and
 * another team's, so the page never confirms that a match exists elsewhere. A newer id cancels the
 * older request.
 */
export function useMatch(id: () => string) {
  const match = shallowRef<ListedMatch | null>(null)
  const status = ref<'loading' | 'ready' | 'failed' | 'not_found'>('loading')
  let current: AbortController | null = null
  onScopeDispose(() => current?.abort())

  async function load() {
    current?.abort()
    const controller = (current = new AbortController())
    match.value = null
    status.value = 'loading'
    try {
      match.value = await apiRequest(teamPath(`/matches/${encodeURIComponent(id())}`), {
        schema: matchResponseSchema,
        signal: controller.signal,
        timeoutMs: LOAD_TIMEOUT_MS,
      })
      status.value = 'ready'
    } catch (error) {
      if (controller.signal.aborted) return
      if (!(error instanceof ApiError)) throw error
      status.value = error.status === 404 ? 'not_found' : 'failed'
    }
  }

  /**
   * Deletes the match; the server checks that it is the caller's own. On success, `notice` is
   * left for Results to show once.
   */
  async function remove(notice: string): Promise<{ ok: true } | { ok: false; error: ApiError }> {
    const target = id() // the match the dialog named, even if the route moves on meanwhile
    try {
      await apiRequest(teamPath(`/matches/${encodeURIComponent(target)}`), {
        method: 'DELETE',
        schema: z.undefined(),
        timeoutMs: LOAD_TIMEOUT_MS,
      })
      deletedNotice = notice
      return { ok: true }
    } catch (error) {
      if (!(error instanceof ApiError)) throw error
      return { ok: false, error }
    }
  }

  watch(id, load, { immediate: true })
  return { match, status, reload: load, remove }
}

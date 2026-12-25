import { onScopeDispose, ref, shallowRef, watch } from 'vue'
import type { LocationQuery } from 'vue-router'
import type { z } from 'zod'
import type { Archetype } from '../../shared/contracts/archetypes'
import { FORMATS, type Format } from '../../shared/contracts/common'
import { matchListResponseSchema, type ListedMatch } from '../../shared/contracts/matches'
import { reportFiltersSchema, type ReportFilters } from '../../shared/contracts/reports'
import { ApiError, apiRequest, LOAD_TIMEOUT_MS, teamPath } from '../lib/api'
import { loadCatalog } from './useArchetypes'

const FILTER_KEYS = Object.keys(reportFiltersSchema.shape) as (keyof ReportFilters)[]

/**
 * Reads report filters from the URL query (FRONTEND_ARCHITECTURE §6). Each value is checked on its
 * own against the shared contract, so one bad value is dropped (and named in `dropped`) without
 * losing the rest. The server still validates every filter, including team ownership.
 */
export function parseFilters(query: LocationQuery): { filters: ReportFilters; dropped: string[] } {
  const filters: Record<string, unknown> = {}
  const dropped: string[] = []
  for (const key of FILTER_KEYS) {
    const raw = query[key]
    if (raw === undefined) continue
    const parsed = reportFiltersSchema.shape[key].safeParse(raw)
    if (parsed.success) filters[key] = parsed.data
    else dropped.push(key)
  }
  const result = reportFiltersSchema.safeParse(filters)
  if (result.success) return { filters: result.data, dropped }
  // The only cross-field rule: a player filter needs the team view.
  delete filters.player
  dropped.push('player')
  return { filters: reportFiltersSchema.parse(filters), dropped }
}

/** The URL query for some filters: empty and default values are left out. */
export function filtersToQuery(filters: ReportFilters): Record<string, string> {
  const query: Record<string, string> = {}
  for (const key of FILTER_KEYS) {
    const value = filters[key]
    if (value !== undefined && !(key === 'view' && value === 'my')) query[key] = value
  }
  return query
}

/** The archetypes a filter can name: one format's catalog, or every format's with no format. */
export async function loadFilterArchetypes(
  format: Format | undefined,
): Promise<{ archetypes: Archetype[]; complete: boolean }> {
  const formats = format ? [format] : (Object.keys(FORMATS) as Format[])
  // One format failing keeps the others, with `complete` false; this throws only when none loaded.
  const settled = await Promise.allSettled(formats.map(loadCatalog))
  const loaded = settled.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
  if (loaded.length === 0) throw (settled[0] as PromiseRejectedResult).reason
  return { archetypes: loaded.flat(), complete: loaded.length === formats.length }
}

type Key = () => { viewer: string; filters: ReportFilters }

/**
 * One report request owned by the results page. Every report uses the same normalized filters
 * (FRONTEND_ARCHITECTURE §6); a newer selection (or a different viewer) cancels the older request,
 * so a slow earlier answer never overwrites the current one. `extra` adds params (groupBy); when it
 * returns null the report doesn't apply to this view, and nothing is requested.
 */
export function useReport<S extends z.ZodType>(
  path: string,
  schema: S,
  key: Key,
  extra: () => Record<string, string> | null = () => ({}),
) {
  const data = shallowRef<z.infer<S> | null>(null)
  const status = ref<'loading' | 'ready' | 'failed'>('loading')
  let current: AbortController | null = null
  onScopeDispose(() => current?.abort())

  async function load() {
    current?.abort()
    // Never show the previous selection's rows under the new one, even while this loads.
    data.value = null
    const more = extra()
    if (!more) {
      status.value = 'ready'
      return
    }
    const controller = (current = new AbortController())
    status.value = 'loading'
    const params = new URLSearchParams({ ...filtersToQuery(key().filters), ...more })
    try {
      data.value = await apiRequest(teamPath(`${path}?${params}`), {
        schema,
        signal: controller.signal,
        timeoutMs: LOAD_TIMEOUT_MS,
      })
      status.value = 'ready'
    } catch (error) {
      if (controller.signal.aborted) return
      status.value = 'failed'
      if (!(error instanceof ApiError)) throw error
    }
  }

  watch(() => JSON.stringify([key(), extra()]), load, { immediate: true })
  return { data, status, reload: load }
}

/**
 * Recent matches for the filters, newest first, with cursor paging ("Load more"). First pages and
 * "Load more" share one controller, so a filter change cancels a page in flight and a cursor is
 * only ever sent with the filters it came from.
 */
export function useRecentMatches(key: Key, paused: () => boolean = () => false) {
  const items = shallowRef<ListedMatch[]>([])
  const nextCursor = ref<string | null>(null)
  const status = ref<'loading' | 'ready' | 'failed'>('loading')
  const more = ref<'idle' | 'loading' | 'failed'>('idle')
  let current: AbortController | null = null
  onScopeDispose(() => current?.abort())

  async function fetchPage(cursor: string | null, onFail: () => void) {
    current?.abort()
    const controller = (current = new AbortController())
    const params = new URLSearchParams({
      ...filtersToQuery(key().filters),
      ...(cursor && { cursor }),
    })
    try {
      const res = await apiRequest(teamPath(`/matches?${params}`), {
        schema: matchListResponseSchema,
        signal: controller.signal,
        timeoutMs: LOAD_TIMEOUT_MS,
      })
      items.value = cursor ? [...items.value, ...res.items] : res.items
      nextCursor.value = res.nextCursor
      return true
    } catch (error) {
      if (controller.signal.aborted) return false
      onFail()
      if (!(error instanceof ApiError)) throw error
      return false
    }
  }

  async function load() {
    current?.abort()
    items.value = []
    nextCursor.value = null
    more.value = 'idle'
    status.value = 'loading'
    if (paused()) return
    if (await fetchPage(null, () => (status.value = 'failed'))) status.value = 'ready'
  }

  async function loadMore() {
    if (status.value !== 'ready' || !nextCursor.value || more.value === 'loading') return
    more.value = 'loading'
    if (await fetchPage(nextCursor.value, () => (more.value = 'failed'))) more.value = 'idle'
  }

  watch(() => JSON.stringify([key(), paused()]), load, { immediate: true })
  return { items, status, reload: load, nextCursor, more, loadMore }
}

import { onScopeDispose, ref, shallowRef, watch } from 'vue'
import type { LocationQuery } from 'vue-router'
import {
  reportFiltersSchema,
  summaryResponseSchema,
  type ReportFilters,
  type SummaryResponse,
} from '../../shared/contracts/reports'
import { ApiError, apiRequest } from '../lib/api'

const LOAD_TIMEOUT_MS = 15_000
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

/**
 * The results page's summary owner. A newer filter selection (or a different viewer) cancels the
 * older request, so a slow earlier answer never overwrites the current one.
 */
export function useResultsSummary(key: () => { viewer: string; filters: ReportFilters }) {
  const summary = shallowRef<SummaryResponse | null>(null)
  const status = ref<'loading' | 'ready' | 'failed'>('loading')
  let current: AbortController | null = null
  onScopeDispose(() => current?.abort())

  async function load() {
    current?.abort()
    const controller = (current = new AbortController())
    status.value = 'loading'
    const params = new URLSearchParams(filtersToQuery(key().filters))
    try {
      summary.value = await apiRequest(`/reports/summary?${params}`, {
        schema: summaryResponseSchema,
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

  watch(() => JSON.stringify(key()), load, { immediate: true })
  return { summary, status, reload: load }
}

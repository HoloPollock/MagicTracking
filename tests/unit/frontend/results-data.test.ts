import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import type { ReportFilters } from '../../../shared/contracts/reports'
import {
  filtersToQuery,
  parseFilters,
  useResultsSummary,
} from '../../../src/composables/useResults'

const summary = (wins: number, losses: number, draws: number) => ({
  wins,
  losses,
  draws,
  total: wins + losses + draws,
  decisive: wins + losses,
  winRate: wins / (wins + losses),
  ciLower: 0.1,
  ciUpper: 0.9,
})
const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })

afterEach(() => vi.unstubAllGlobals())

describe('results filters in the URL', () => {
  it('round-trips filters through the query, leaving out the default view', () => {
    const filters: ReportFilters = {
      view: 'team',
      player: 'm-sam',
      format: 'modern',
      opponentArchetype: 'unknown',
    }
    const query = filtersToQuery(filters)
    expect(query).toEqual({
      view: 'team',
      player: 'm-sam',
      format: 'modern',
      opponentArchetype: 'unknown',
    })
    expect(parseFilters(query)).toEqual({ filters, dropped: [] })
    expect(filtersToQuery({ view: 'my' })).toEqual({})
    expect(parseFilters({})).toEqual({ filters: { view: 'my' }, dropped: [] })
  })

  it('drops invalid values one by one and names them', () => {
    expect(parseFilters({ view: 'team', format: 'vintage', deck: 'd1' })).toEqual({
      filters: { view: 'team', deck: 'd1' },
      dropped: ['format'],
    })
    // Repeated keys arrive as arrays; they are not a valid single value.
    expect(parseFilters({ format: ['modern', 'pioneer'] }).dropped).toEqual(['format'])
  })

  it('drops a player filter outside the team view', () => {
    expect(parseFilters({ player: 'm-sam', format: 'modern' })).toEqual({
      filters: { view: 'my', format: 'modern' },
      dropped: ['player'],
    })
  })
})

describe('results summary', () => {
  it('ignores a slow earlier response once the filters have changed', async () => {
    const pending: ((r: Response) => void)[] = []
    const fetch = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          pending.push(resolve)
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
        }),
    )
    vi.stubGlobal('fetch', fetch)
    const filters = ref<ReportFilters>({ view: 'my' })
    const scope = effectScope()
    const s = scope.run(() =>
      useResultsSummary(() => ({ viewer: 'm-me', filters: filters.value })),
    )!

    filters.value = { view: 'my', format: 'modern' }
    await flushPromises()
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      '/api/v1/reports/summary?',
      '/api/v1/reports/summary?format=modern',
    ])
    pending[1]!(json(summary(6, 3, 1)))
    await flushPromises()
    pending[0]!(json(summary(0, 1, 0)))
    await flushPromises()
    expect(s.status.value).toBe('ready')
    expect(s.summary.value?.wins).toBe(6)
    scope.stop()
  })
})

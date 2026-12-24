import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { FORMATS, type Format } from '../../../shared/contracts/common'
import { summaryResponseSchema, type ReportFilters } from '../../../shared/contracts/reports'
import {
  filtersToQuery,
  loadFilterArchetypes,
  parseFilters,
  useRecentMatches,
  useReport,
} from '../../../src/composables/useResults'
import { clearPrivateState } from '../../../src/composables/useSession'
import { LOAD_TIMEOUT_MS } from '../../../src/lib/api'
import { stallRequests, TEAM_API } from './session-fixture'

/** A summary response, with the teammate-games count the server always sends. */
const summary = (wins: number, losses: number, draws: number) => ({
  wins,
  losses,
  draws,
  total: wins + losses + draws,
  decisive: wins + losses,
  winRate: wins / (wins + losses),
  ciLower: 0.1,
  ciUpper: 0.9,
  excludedTeammateGames: 0,
})
const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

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

describe('filter archetypes', () => {
  it('offers the other formats when one never answers (#574)', async () => {
    clearPrivateState('unauthenticated') // no catalogs from an earlier test
    const { silent, expire } = stallRequests(LOAD_TIMEOUT_MS)
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const format = url.split('format=')[1]!
      if (format === 'pioneer') return silent(init)
      return json({ archetypes: [{ id: format, format, displayName: 'X', canonicalId: format }] })
    })
    vi.stubGlobal('fetch', fetch)
    const loading = loadFilterArchetypes(undefined)
    await flushPromises()
    expire()
    const others = (Object.keys(FORMATS) as Format[]).filter((f) => f !== 'pioneer')
    const { archetypes, complete } = await loading
    expect(archetypes.map((a) => a.id)).toEqual(others)
    expect(complete).toBe(false)
    expect(fetch).toHaveBeenCalledTimes(others.length + 1)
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
      useReport('/reports/summary', summaryResponseSchema, () => ({
        viewer: 'm-me',
        filters: filters.value,
      })),
    )!

    filters.value = { view: 'my', format: 'modern' }
    await flushPromises()
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${TEAM_API}/reports/summary?`,
      `${TEAM_API}/reports/summary?format=modern`,
    ])
    pending[1]!(json(summary(6, 3, 1)))
    await flushPromises()
    pending[0]!(json(summary(0, 1, 0)))
    await flushPromises()
    expect(s.status.value).toBe('ready')
    expect(s.data.value?.wins).toBe(6)
    scope.stop()
  })
})

describe('recent matches', () => {
  const match = (id: string, isOwn = true) => ({
    id,
    reporter: { membershipId: 'm-me', displayName: 'Sam' },
    deck: { id: 'd1', name: 'Rakdos' },
    format: 'pioneer',
    ownArchetype: { id: 'a1', displayName: 'Rakdos Midrange' },
    opponent: { kind: 'unknown' },
    mode: 'match_only',
    games: [],
    outcome: 'W',
    note: null,
    opponentMember: null,
    loggedAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
    version: 1,
    isOwn,
  })

  it('appends the next page with the cursor, and restarts when the filters change', async () => {
    const fetch = vi.fn(async (url: string) =>
      url.includes('cursor=c1')
        ? json({ items: [match('m2')], nextCursor: null })
        : json({ items: [match('m1')], nextCursor: 'c1' }),
    )
    vi.stubGlobal('fetch', fetch)
    const filters = ref<ReportFilters>({ view: 'my' })
    const scope = effectScope()
    const r = scope.run(() => useRecentMatches(() => ({ viewer: 'm-me', filters: filters.value })))!
    await flushPromises()
    expect(r.items.value.map((m) => m.id)).toEqual(['m1'])

    await r.loadMore()
    expect(fetch.mock.calls.at(-1)?.[0]).toBe(`${TEAM_API}/matches?cursor=c1`)
    expect(r.items.value.map((m) => m.id)).toEqual(['m1', 'm2'])
    expect(r.nextCursor.value).toBeNull()

    filters.value = { view: 'team' }
    await flushPromises()
    expect(fetch.mock.calls.at(-1)?.[0]).toBe(`${TEAM_API}/matches?view=team`)
    expect(r.items.value.map((m) => m.id)).toEqual(['m1'])
    expect(r.nextCursor.value).toBe('c1')
    scope.stop()
  })

  it('drops a Load more page that was in flight when the filters changed', async () => {
    const pending: ((r: Response) => void)[] = []
    const fetch = vi.fn((url: string, init?: RequestInit) =>
      url.includes('cursor=')
        ? new Promise<Response>((resolve, reject) => {
            pending.push(resolve)
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
          })
        : Promise.resolve(
            json({ items: [match(url.includes('team') ? 't1' : 'm1')], nextCursor: 'c1' }),
          ),
    )
    vi.stubGlobal('fetch', fetch)
    const filters = ref<ReportFilters>({ view: 'my' })
    const scope = effectScope()
    const r = scope.run(() => useRecentMatches(() => ({ viewer: 'm-me', filters: filters.value })))!
    await flushPromises()
    const more = r.loadMore()
    filters.value = { view: 'team' }
    await flushPromises()
    pending[0]?.(json({ items: [match('old')], nextCursor: null }))
    await more
    await flushPromises()
    expect(r.items.value.map((m) => m.id)).toEqual(['t1'])
    expect(r.nextCursor.value).toBe('c1')
    expect(r.more.value).toBe('idle')
    scope.stop()
  })
})

describe('report loader', () => {
  it('clears the previous rows when a newer selection fails', async () => {
    let fail = false
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        fail
          ? new Response(
              JSON.stringify({ error: { code: 'internal', message: 'x', requestId: 'r' } }),
              {
                status: 500,
              },
            )
          : json(summary(6, 3, 1)),
      ),
    )
    const filters = ref<ReportFilters>({ view: 'my' })
    const scope = effectScope()
    const r = scope.run(() =>
      useReport('/reports/summary', summaryResponseSchema, () => ({
        viewer: 'm-me',
        filters: filters.value,
      })),
    )!
    await flushPromises()
    expect(r.data.value?.wins).toBe(6)
    fail = true
    filters.value = { view: 'team' }
    await flushPromises()
    expect(r.status.value).toBe('failed')
    expect(r.data.value).toBeNull()
    scope.stop()
  })
})

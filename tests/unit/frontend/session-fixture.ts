import { vi } from 'vitest'
import type { Component } from 'vue'
import type { RouteRecordRaw } from 'vue-router'
import type { BootstrapResponse } from '../../../shared/contracts/bootstrap'
import { loadSession, resetSessionForTests } from '../../../src/composables/useSession'
import { setRouteTeam } from '../../../src/lib/api'

export const bootstrapFixture: BootstrapResponse = {
  viewer: {
    membershipId: '11111111-1111-4111-8111-111111111111',
    displayName: 'Sam',
    role: 'member',
  },
  team: { name: 'Test Team' },
  capabilities: { canInvite: false, canManageMembers: false, canManageArchetypes: false },
  formats: [],
  decks: [],
  rememberedDeckId: null,
  archetypes: [],
  flags: { example: false, multiTeam: false },
}

/** The team every frontend unit test runs in; team-scoped paths read it like the route's `:teamId`. */
export const TEST_TEAM_ID = '00000000-0000-4000-8000-0000000000aa'
setRouteTeam(() => TEST_TEAM_ID)
/** The test team's pages live under this path. */
export const TEAM_ROUTE = `/t/${TEST_TEAM_ID}`
/** The test team's API lives under this path. */
export const TEAM_API = `/api/v1/teams/${TEST_TEAM_ID}`
/** A page path in the test team: `teamRoute('/results')` is `/t/<id>/results`; `/` is the logger. */
export const teamRoute = (path = '/') => TEAM_ROUTE + (path === '/' ? '' : path)
/** An API URL without `/api/v1` and any team prefix, so fetch mocks can route on the endpoint alone. */
export const API_PREFIX = /^\/api\/v1(?:\/teams\/[^/?]+(?=\/))?/

/** Puts the app's session in the signed-in member state, as after a successful bootstrap. */
export async function readySession(overrides: Partial<BootstrapResponse> = {}) {
  resetSessionForTests()
  const body = { ...bootstrapFixture, ...overrides }
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })),
  )
  await loadSession(TEST_TEAM_ID)
  vi.unstubAllGlobals()
}

/** A signed-in session with these flags on or off; the rest keep the fixture's values. */
export function withFlags(flags: Partial<BootstrapResponse['flags']>) {
  return readySession({ flags: { ...bootstrapFixture.flags, ...flags } })
}

/**
 * A server that never answers: `silent` is the fetch, which rejects only when its signal aborts,
 * and `expire` runs out every request limit of `ms` set so far. Restore with `vi.restoreAllMocks`.
 */
export function stallRequests(ms: number) {
  const limits: AbortController[] = []
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((limit) => {
    const controller = new AbortController()
    if (limit === ms) limits.push(controller)
    return controller.signal
  })
  return {
    silent: (init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason as Error))
      }),
    expire: () => {
      for (const c of limits) c.abort(new DOMException('The operation timed out.', 'TimeoutError'))
    },
  }
}

const elsewhere = { template: '<p>elsewhere</p>' }

/** The app's team route names, for mounting a page with a router of its own; the rest are stubs. */
export function teamTestRoutes(pages: Record<string, Component> = {}): RouteRecordRaw[] {
  const paths = {
    logger: '',
    results: 'results',
    match: 'matches/:id',
    decks: 'decks',
    team: 'team',
    'admin-archetypes': 'admin/archetypes',
  }
  return [
    {
      path: '/t/:teamId',
      children: Object.entries(paths).map(([name, path]) => ({
        path,
        name,
        component: pages[name] ?? elsewhere,
      })),
    },
    { path: '/:p(.*)*', component: elsewhere },
  ]
}

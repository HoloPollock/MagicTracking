// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import {
  loadSession,
  onClearPrivateState,
  resetSessionForTests,
  useSession,
} from '../../../src/composables/useSession'
import { apiRequest } from '../../../src/lib/api'
import { createAppRouter } from '../../../src/router'
import { installSessionGuards, safeNextPath } from '../../../src/router/guards'
import { z } from 'zod'

const bootstrap = {
  viewer: {
    membershipId: '11111111-1111-4111-8111-111111111111',
    displayName: 'Sam',
    role: 'member',
  },
  capabilities: { canInvite: false, canManageMembers: false, canManageArchetypes: false },
  formats: [],
  decks: [],
  rememberedDeckId: null,
  archetypes: [],
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const apiError = (status: number, code: string) =>
  json(status, { error: { code, message: 'x', requestId: 'req-1' } })

function stubApi(route: (path: string) => Response) {
  const fetch = vi.fn(async (url: string) => route(url.replace('/api/v1', '')))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

async function routerAt(path: string) {
  const router = createAppRouter(createMemoryHistory())
  installSessionGuards(router)
  await router.push(path)
  await router.isReady()
  return router
}

beforeEach(() => resetSessionForTests())
afterEach(() => vi.unstubAllGlobals())

describe('session bootstrap', () => {
  it('makes one request for concurrent callers', async () => {
    const fetch = stubApi(() => json(200, bootstrap))
    const [a, b] = await Promise.all([loadSession(), loadSession()])

    expect([a, b]).toEqual(['ready', 'ready'])
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(useSession().bootstrap.value?.viewer.displayName).toBe('Sam')
  })

  it('retries with a fresh request after a failed load', async () => {
    const fetch = stubApi(() => apiError(500, 'internal'))
    expect(await loadSession()).toBe('failed')
    expect(await loadSession()).toBe('failed')
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})

describe('route guards', () => {
  it('lets a member through to a private page', async () => {
    stubApi(() => json(200, bootstrap))
    expect((await routerAt('/results')).currentRoute.value.name).toBe('results')
  })

  it('sends a signed-out visitor to login with a return path', async () => {
    stubApi(() => apiError(401, 'unauthenticated'))
    const route = (await routerAt('/matches/abc?x=1')).currentRoute.value
    expect(route.name).toBe('login')
    expect(route.query.next).toBe('/matches/abc?x=1')
  })

  it.each([
    [403, 'access_removed'],
    [403, 'forbidden'],
  ])('sends a signed-in non-member (%i %s) to access-required', async (status, code) => {
    stubApi(() => apiError(status, code))
    expect((await routerAt('/')).currentRoute.value.name).toBe('access-required')
  })

  it.each(['/login', '/join/tok', '/access-required'])('%s needs no bootstrap', async (path) => {
    const fetch = stubApi(() => apiError(401, 'unauthenticated'))
    expect((await routerAt(path)).currentRoute.value.path).toBe(path)
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    ['/results?a=1', '/results?a=1'],
    ['//evil.example', '/'],
    ['/\\evil.example', '/'],
    ['https://evil.example', '/'],
    [undefined, '/'],
  ])('safeNextPath(%s) is %s', (raw, expected) => {
    expect(safeNextPath(raw)).toBe(expected)
  })
})

describe('losing the session later', () => {
  it.each([
    [403, 'access_removed', 'access-required', 'no-access'],
    [401, 'unauthenticated', 'login', 'unauthenticated'],
  ])('a %i %s clears private state and routes away', async (status, code, page, state) => {
    let failNext = false
    stubApi(() => (failNext ? apiError(status, code) : json(200, bootstrap)))
    const router = await routerAt('/results')
    const cleared = vi.fn()
    onClearPrivateState(cleared)

    failNext = true
    await expect(apiRequest('/decks', { schema: z.unknown() })).rejects.toMatchObject({ code })
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe(page))

    expect(cleared).toHaveBeenCalledOnce()
    expect(useSession().bootstrap.value).toBeNull()
    expect(useSession().status.value).toBe(state)
  })
})

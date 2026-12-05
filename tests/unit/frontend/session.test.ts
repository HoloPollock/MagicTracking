// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import {
  BOOTSTRAP_TIMEOUT_MS,
  clearPrivateState,
  loadSession,
  onClearPrivateState,
  resetSessionForTests,
  signOut,
  useSession,
} from '../../../src/composables/useSession'
import { authClient } from '../../../src/lib/auth'
import { apiRequest } from '../../../src/lib/api'
import { createAppRouter } from '../../../src/router'
import { installSessionGuards, safeNextPath } from '../../../src/router/guards'
import { z } from 'zod'
import { bootstrapFixture as bootstrap } from './session-fixture'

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
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('session bootstrap', () => {
  it('makes one request for concurrent callers', async () => {
    const fetch = stubApi(() => json(200, bootstrap))
    const [a, b] = await Promise.all([loadSession(), loadSession()])

    expect([a, b]).toEqual(['ready', 'ready'])
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(useSession().bootstrap.value?.viewer.displayName).toBe('Sam')
  })

  it('gives the bootstrap a time limit and treats a timeout as a failed load', async () => {
    let signal: AbortSignal | null | undefined
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        signal = init.signal
        throw new DOMException('The operation timed out.', 'TimeoutError')
      }),
    )

    expect(await loadSession()).toBe('failed')
    expect(signal).toBeInstanceOf(AbortSignal) // the wrapper's timeout signal (tested in api.test.ts)
    expect(BOOTSTRAP_TIMEOUT_MS).toBeGreaterThan(0)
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

  it.each(['/login', '/join#tok', '/access-required'])('%s needs no bootstrap', async (path) => {
    const fetch = stubApi(() => apiError(401, 'unauthenticated'))
    expect((await routerAt(path)).currentRoute.value.fullPath).toBe(path)
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    ['/results?a=1', '/results?a=1'],
    ['//evil.example', '/'],
    ['/\\evil.example', '/'],
    ['https://evil.example', '/'],
    ['/\t/evil.example', '/'],
    ['/%09/evil.example', '/%09/evil.example'],
    [undefined, '/'],
  ])('safeNextPath(%s) is %s', (raw, expected) => {
    expect(safeNextPath(raw)).toBe(expected)
  })
})

describe('after sign-out', () => {
  it('sends Back to a private page to login, not the cached first load', async () => {
    let signedIn = true
    const fetch = stubApi(() =>
      signedIn ? json(200, bootstrap) : apiError(401, 'unauthenticated'),
    )
    vi.spyOn(authClient, 'signOut').mockImplementation(async () => {
      signedIn = false
    })
    const router = await routerAt('/results')

    await signOut()
    await router.push('/decks')
    expect(router.currentRoute.value.name).toBe('login')
    expect(fetch).toHaveBeenCalledTimes(2) // asked the server again
  })

  it('ignores a bootstrap that answers after private state was cleared', async () => {
    let answer!: (res: Response) => void
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((r) => (answer = r))),
    )
    const pending = loadSession()

    clearPrivateState('unauthenticated')
    answer(json(200, bootstrap))
    await pending

    expect(useSession().status.value).toBe('unauthenticated')
    expect(useSession().bootstrap.value).toBeNull()
  })

  it('lets a newer load decide when an old one answers late', async () => {
    const answers: ((res: Response) => void)[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((r) => answers.push(r))),
    )
    const old = loadSession()
    clearPrivateState('unauthenticated')
    const fresh = loadSession()

    answers[0]!(apiError(500, 'internal')) // the stale one fails late
    answers[1]!(json(200, bootstrap))

    expect(await old).toBe('ready')
    expect(await fresh).toBe('ready')
    expect(useSession().status.value).toBe('ready')
  })

  it('sends a signed-in member away from login to the return path', async () => {
    stubApi(() => json(200, bootstrap))
    const router = await routerAt('/')
    await router.push('/login?next=/results')
    expect(router.currentRoute.value.path).toBe('/results')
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

    await router.push('/results') // Back, or any link to a private page
    expect(router.currentRoute.value.name).toBe(page)
  })
})

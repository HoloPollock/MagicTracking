import { afterEach, describe, expect, it, vi } from 'vitest'
import { createArchetype, loadCatalog, seedCatalog } from '../../../src/composables/useArchetypes'
import { SAVE_TIMEOUT_MS } from '../../../src/composables/useMatchDraft'
import { clearPrivateState } from '../../../src/composables/useSession'
import { LOAD_TIMEOUT_MS } from '../../../src/lib/api'
import { API_PREFIX, stallRequests, TEAM_API } from './session-fixture'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function stub(route: (method: string, path: string) => Response) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) =>
    route(init?.method ?? 'GET', url.replace(API_PREFIX, '')),
  )
  vi.stubGlobal('fetch', fetch)
  return fetch
}
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('archetype catalogs', () => {
  const arch = (id: string, displayName: string) => ({
    id,
    format: 'modern' as const,
    displayName,
    canonicalId: id,
  })

  it('loads a format once for concurrent callers and reuses a seeded one', async () => {
    clearPrivateState('unauthenticated')
    const fetch = stub(() => json(200, { archetypes: [arch('m1', 'Murktide')] }))
    const [a, b] = await Promise.all([loadCatalog('modern'), loadCatalog('modern')])
    expect(a).toBe(b)
    expect(fetch).toHaveBeenCalledOnce()
    expect(fetch.mock.calls[0]![0]).toBe(`${TEAM_API}/archetypes?format=modern`)

    seedCatalog('pioneer', [])
    await loadCatalog('pioneer')
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('keeps a newer request when an older one settles after a sign-out', async () => {
    clearPrivateState('unauthenticated')
    const answers: (() => void)[] = []
    const fetch = vi.fn(
      () =>
        new Promise<Response>((resolve) =>
          answers.push(() => resolve(json(200, { archetypes: [arch('m1', 'Murktide')] }))),
        ),
    )
    vi.stubGlobal('fetch', fetch)
    const before = loadCatalog('modern') // the first visit
    clearPrivateState('unauthenticated') // sign-out while it loads
    const after = loadCatalog('modern') // signed in again: a new request
    answers[0]!() // the first visit's answer arrives late
    await before
    void loadCatalog('modern') // must join the new request, not start a third
    expect(fetch).toHaveBeenCalledTimes(2)
    answers[1]!()
    await after
  })

  it('adds a created archetype to the catalog, and reuses an existing one by name', async () => {
    clearPrivateState('unauthenticated')
    seedCatalog('modern', [arch('m1', 'Murktide')])
    stub((method) =>
      method === 'POST'
        ? json(201, { archetype: arch('m2', 'Rhinos'), created: true })
        : json(500, {}),
    )
    const before = await loadCatalog('modern')
    expect(await createArchetype('modern', ' Rhinos ')).toMatchObject({
      archetype: { id: 'm2' },
      created: true,
    })
    const after = await loadCatalog('modern')
    expect(after.map((a) => a.id)).toEqual(['m1', 'm2'])
    expect(after).not.toBe(before) // a new array, so renders update

    stub(() => json(200, { archetype: arch('m1', 'Murktide'), created: false }))
    expect(await createArchetype('modern', 'murktide')).toMatchObject({
      archetype: { id: 'm1' },
      created: false,
    })
    expect((await loadCatalog('modern')).map((a) => a.id)).toEqual(['m1', 'm2'])
  })

  it('lets a failed load be retried', async () => {
    clearPrivateState('unauthenticated')
    stub(() => json(500, {}))
    await expect(loadCatalog('modern')).rejects.toMatchObject({ code: 'bad_response' })
    stub(() => json(200, { archetypes: [arch('m1', 'Murktide')] }))
    expect((await loadCatalog('modern')).map((a) => a.id)).toEqual(['m1'])
  })

  it('gives up on a load the server never answers, and asks again next time (#574)', async () => {
    clearPrivateState('unauthenticated')
    const { silent, expire } = stallRequests(LOAD_TIMEOUT_MS)
    vi.stubGlobal('fetch', (_url: string, init?: RequestInit) => silent(init))
    const waiting = Promise.allSettled([loadCatalog('modern'), loadCatalog('modern')])
    expire()
    const timedOut = { status: 'rejected', reason: { code: 'network_error' } }
    expect(await waiting).toMatchObject([timedOut, timedOut])

    const fetch = stub(() => json(200, { archetypes: [arch('m1', 'Murktide')] }))
    expect((await loadCatalog('modern')).map((a) => a.id)).toEqual(['m1'])
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('keeps a load that finishes after sign-out out of the cache', async () => {
    clearPrivateState('unauthenticated')
    let answer!: (r: Response) => void
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((r) => (answer = r))),
    )
    const load = loadCatalog('standard')
    clearPrivateState('unauthenticated')
    answer(json(200, { archetypes: [arch('s1', 'Domain')] }))
    await load
    const fetch = stub(() => json(200, { archetypes: [] }))
    await loadCatalog('standard')
    expect(fetch).toHaveBeenCalledOnce() // nothing cached from the old session
  })

  it('forgets catalogs when private state is cleared', async () => {
    seedCatalog('standard', [arch('s1', 'Domain')])
    clearPrivateState('unauthenticated')
    const fetch = stub(() => json(200, { archetypes: [] }))
    await loadCatalog('standard')
    expect(fetch).toHaveBeenCalledOnce()
  })
})

it('gives up on a create the server never answers (#568)', async () => {
  const expiry = new AbortController()
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(expiry.signal)
  vi.stubGlobal(
    'fetch',
    (_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal!.reason))
      }),
  )
  const result = createArchetype('modern', 'Murktide')
  expect(timeout).toHaveBeenCalledExactlyOnceWith(SAVE_TIMEOUT_MS)
  expiry.abort(new DOMException('The operation timed out.', 'TimeoutError'))
  await expect(result).rejects.toMatchObject({ code: 'network_error' })
  timeout.mockRestore()
})

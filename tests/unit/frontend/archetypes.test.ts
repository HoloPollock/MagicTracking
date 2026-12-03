import { afterEach, describe, expect, it, vi } from 'vitest'
import { createArchetype, loadCatalog, seedCatalog } from '../../../src/composables/useArchetypes'
import { clearPrivateState } from '../../../src/composables/useSession'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function stub(route: (method: string, path: string) => Response) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) =>
    route(init?.method ?? 'GET', url.replace('/api/v1', '')),
  )
  vi.stubGlobal('fetch', fetch)
  return fetch
}
afterEach(() => vi.unstubAllGlobals())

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
    expect(fetch.mock.calls[0]![0]).toBe('/api/v1/archetypes?format=modern')

    seedCatalog('pioneer', [])
    await loadCatalog('pioneer')
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('adds a created archetype to the catalog, and reuses an existing one by name', async () => {
    clearPrivateState('unauthenticated')
    seedCatalog('modern', [arch('m1', 'Murktide')])
    stub((method) =>
      method === 'POST'
        ? json(201, { archetype: arch('m2', 'Rhinos'), created: true })
        : json(500, {}),
    )
    expect(await createArchetype('modern', ' Rhinos ')).toMatchObject({ id: 'm2' })
    expect((await loadCatalog('modern')).map((a) => a.id)).toEqual(['m1', 'm2'])

    stub(() => json(200, { archetype: arch('m1', 'Murktide'), created: false }))
    expect(await createArchetype('modern', 'murktide')).toMatchObject({ id: 'm1' })
    expect((await loadCatalog('modern')).map((a) => a.id)).toEqual(['m1', 'm2'])
  })

  it('forgets catalogs when private state is cleared', async () => {
    seedCatalog('standard', [arch('s1', 'Domain')])
    clearPrivateState('unauthenticated')
    const fetch = stub(() => json(200, { archetypes: [] }))
    await loadCatalog('standard')
    expect(fetch).toHaveBeenCalledOnce()
  })
})

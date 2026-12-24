import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ARCHETYPE_MERGE_SELF,
  ARCHETYPE_NAME_TAKEN,
  type AdminArchetype,
} from '../../../shared/contracts/archetypes'
import { useArchetypeAdmin } from '../../../src/composables/useArchetypeAdmin'
import { loadCatalog, seedCatalog } from '../../../src/composables/useArchetypes'
import { clearPrivateState } from '../../../src/composables/useSession'
import { API_PREFIX } from './session-fixture'

const uid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
const row = (n: number, name: string): AdminArchetype => ({
  id: uid(n),
  format: 'modern',
  displayName: name,
  deckCount: n,
  matchCount: n * 2,
  aliases: [],
})
const LIST = [row(1, 'Izzet Phoenix'), row(2, 'Rakdos Midrange')]
const json = (status: number, body: unknown) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
const refusal = (field: string, code: string) =>
  json(422, {
    error: {
      code: 'validation_failed',
      message: 'x',
      requestId: 'r',
      fieldErrors: { [field]: [{ code, message: 'x' }] },
    },
  })
const canonical = (a: AdminArchetype) => ({
  id: a.id,
  format: a.format,
  displayName: a.displayName,
  canonicalId: a.id,
})

function stub(route: (method: string, path: string) => Response | undefined = () => undefined) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const path = url.replace(API_PREFIX, '')
    return route(method, path) ?? json(200, { archetypes: LIST })
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}
const calls = (fetch: ReturnType<typeof stub>) =>
  fetch.mock.calls.map(([u, i]) => `${i?.method ?? 'GET'} ${u.replace(API_PREFIX, '')}`)

afterEach(() => {
  vi.unstubAllGlobals()
  clearPrivateState('unauthenticated') // the logger's catalogs outlive a test
})

describe('archetype admin data', () => {
  it('loads the admin catalog for the chosen format', async () => {
    const fetch = stub()
    let format: 'modern' | 'pioneer' = 'pioneer'
    const admin = useArchetypeAdmin(() => format)
    await admin.load()
    expect(calls(fetch)).toEqual(['GET /archetypes?format=pioneer&view=admin'])
    expect(admin.status.value).toBe('ready')
    expect(admin.archetypes.value).toEqual(LIST)
    format = 'modern'
    await admin.load()
    expect(calls(fetch).at(-1)).toBe('GET /archetypes?format=modern&view=admin')
  })

  it('reports a failed load', async () => {
    stub(() => json(500, { error: { code: 'internal', message: 'x', requestId: 'r' } }))
    const admin = useArchetypeAdmin(() => 'modern')
    await admin.load()
    expect(admin.status.value).toBe('failed')
  })

  it('renames with PATCH, reloads, and drops the logger catalog for that format', async () => {
    const fetch = stub((m) =>
      m === 'PATCH' ? json(200, { archetype: canonical(row(1, 'Phoenix')) }) : undefined,
    )
    seedCatalog('modern', [canonical(LIST[0]!)])
    const admin = useArchetypeAdmin(() => 'modern')
    expect(await admin.rename(LIST[0]!, 'Phoenix')).toEqual({ ok: true })
    expect(JSON.parse(String(fetch.mock.calls[0]![1]!.body))).toEqual({ displayName: 'Phoenix' })
    expect(calls(fetch)).toEqual([
      `PATCH /archetypes/${uid(1)}`,
      'GET /archetypes?format=modern&view=admin',
    ])
    fetch.mockImplementationOnce(async () => json(200, { archetypes: [] }))
    await loadCatalog('modern')
    expect(calls(fetch).at(-1)).toBe('GET /archetypes?format=modern')
  })

  it('names a taken name, and changes nothing', async () => {
    const fetch = stub((m) =>
      m === 'PATCH' ? refusal('displayName', ARCHETYPE_NAME_TAKEN) : undefined,
    )
    const admin = useArchetypeAdmin(() => 'modern')
    expect(await admin.rename(LIST[0]!, 'Rakdos Midrange')).toEqual({
      ok: false,
      problem: ARCHETYPE_NAME_TAKEN,
    })
    expect(calls(fetch)).toEqual([`PATCH /archetypes/${uid(1)}`])
  })

  it('merges with { targetId }, and names a merge refusal', async () => {
    let refuse = false
    const fetch = stub((m) => {
      if (m !== 'POST') return undefined
      if (refuse) return refusal('targetId', ARCHETYPE_MERGE_SELF)
      return json(200, { target: canonical(LIST[1]!), merged: [canonical(LIST[0]!)] })
    })
    const admin = useArchetypeAdmin(() => 'modern')
    expect(await admin.merge(LIST[0]!, LIST[1]!)).toEqual({ ok: true })
    expect(calls(fetch)[0]).toBe(`POST /archetypes/${uid(1)}/merge`)
    expect(JSON.parse(String(fetch.mock.calls[0]![1]!.body))).toEqual({ targetId: uid(2) })
    refuse = true
    expect(await admin.merge(LIST[0]!, LIST[0]!)).toEqual({
      ok: false,
      problem: ARCHETYPE_MERGE_SELF,
    })
  })

  it('tells an unknown field refusal from a failed request', async () => {
    let answer = refusal('displayName', 'too_long')
    stub((m) => (m === 'PATCH' ? answer : undefined))
    const admin = useArchetypeAdmin(() => 'modern')
    expect(await admin.rename(LIST[0]!, 'x')).toEqual({ ok: false, problem: 'invalid' })
    answer = json(503, { error: { code: 'internal', message: 'x', requestId: 'r' } })
    expect(await admin.rename(LIST[0]!, 'x')).toEqual({ ok: false, problem: 'failed' })
  })

  it('marks the list stale when the refresh after a write fails, until a load succeeds', async () => {
    let refreshFails = true
    stub((m) => {
      if (m === 'PATCH') return json(200, { archetype: canonical(LIST[0]!) })
      if (m === 'GET' && refreshFails)
        return json(503, { error: { code: 'internal', message: 'x', requestId: 'r' } })
    })
    const admin = useArchetypeAdmin(() => 'modern')
    expect(await admin.rename(LIST[0]!, 'Izzet Tempo')).toEqual({ ok: true })
    expect(admin.stale.value).toBe(true)
    refreshFails = false
    await admin.load(true)
    expect(admin.stale.value).toBe(false)
  })

  const unreadable = () => new Response('<h1>Bad gateway</h1>', { status: 502 })
  const lost = (): Response => {
    throw new TypeError('Failed to fetch')
  }
  type Admin = ReturnType<typeof useArchetypeAdmin>
  const rename = (a: Admin) => a.rename(LIST[0]!, 'Phoenix')
  const merge = (a: Admin) => a.merge(LIST[0]!, LIST[1]!)

  it.each([
    ['rename', 'network_error', rename, lost],
    ['rename', 'bad_response', rename, unreadable],
    ['merge', 'network_error', merge, lost],
    ['merge', 'bad_response', merge, unreadable],
  ] as const)(
    'refreshes and forgets the catalog when a %s may have saved: %s (#573)',
    async (_, _code, run, answer) => {
      const fetch = stub((m) => (m === 'GET' ? undefined : answer()))
      seedCatalog('modern', [canonical(LIST[0]!)])
      const admin = useArchetypeAdmin(() => 'modern')
      expect(await run(admin)).toEqual({ ok: false, problem: 'failed' })
      await vi.waitFor(() => expect(admin.archetypes.value).toEqual(LIST))
      expect(calls(fetch).slice(1)).toEqual(['GET /archetypes?format=modern&view=admin'])
      fetch.mockImplementationOnce(async () => json(200, { archetypes: [] }))
      await loadCatalog('modern')
      expect(calls(fetch).at(-1)).toBe('GET /archetypes?format=modern')
    },
  )

  it.each([
    ['the chosen target', uid(2), { ok: true }],
    ['another archetype', uid(3), { ok: false, problem: 'failed' }],
  ])(
    'forgets the catalog when a merge is not found because it had saved into %s',
    async (_, savedInto, result) => {
      const alias = { id: uid(1), displayName: 'Izzet Phoenix' }
      const after = [row(2, 'Rakdos Midrange'), row(3, 'Izzet Tempo')].map((a) =>
        a.id === savedInto ? { ...a, aliases: [alias] } : a,
      )
      const fetch = stub((m) =>
        m === 'GET'
          ? json(200, { archetypes: after })
          : json(404, { error: { code: 'not_found', message: 'x', requestId: 'r' } }),
      )
      seedCatalog('modern', [canonical(LIST[0]!)])
      expect(await merge(useArchetypeAdmin(() => 'modern'))).toEqual(result)
      fetch.mockImplementation(async () => json(200, { archetypes: [] }))
      expect(await loadCatalog('modern')).toEqual([])
      expect(calls(fetch).at(-1)).toBe('GET /archetypes?format=modern')
    },
  )

  it('keeps the list, marked out of date, when the refresh after a lost answer fails too', async () => {
    let offline = false
    stub(() => (offline ? lost() : undefined))
    const admin = useArchetypeAdmin(() => 'modern')
    await admin.load()
    offline = true
    await rename(admin)
    await vi.waitFor(() => expect(admin.stale.value).toBe(true))
    expect(admin.status.value).toBe('ready')
    expect(admin.archetypes.value).toEqual(LIST)
  })

  it.each([403, 409, 422])('refreshes nothing after an ordinary %i refusal', async (status) => {
    const code = { 403: 'forbidden', 409: 'in_use', 422: 'validation_failed' }[status]
    const fetch = stub((m) =>
      m === 'GET' ? undefined : json(status, { error: { code, message: 'x', requestId: 'r' } }),
    )
    seedCatalog('modern', [canonical(LIST[0]!)])
    const admin = useArchetypeAdmin(() => 'modern')
    expect(await rename(admin)).toEqual({ ok: false, problem: 'failed' })
    await loadCatalog('modern')
    expect(calls(fetch)).toEqual([`PATCH /archetypes/${uid(1)}`])
  })

  it('forgets the catalog a rename was for, whatever format is chosen when it saves', async () => {
    let format: 'modern' | 'pioneer' = 'modern'
    const fetch = stub((m) => {
      if (m === 'GET') return undefined
      format = 'pioneer'
      return json(200, { archetype: canonical(LIST[0]!) })
    })
    seedCatalog('modern', [canonical(LIST[0]!)])
    expect(await rename(useArchetypeAdmin(() => format))).toEqual({ ok: true })
    fetch.mockImplementation(async () => json(200, { archetypes: [] }))
    await loadCatalog('modern')
    expect(calls(fetch).at(-1)).toBe('GET /archetypes?format=modern')
  })

  it('forgets the catalog of the archetype, not of the page, on a try after Back (#581)', async () => {
    const fetch = stub((m) =>
      m === 'GET' ? undefined : json(200, { archetype: canonical(LIST[0]!) }),
    )
    seedCatalog('modern', [canonical(LIST[0]!)])
    await rename(useArchetypeAdmin(() => 'pioneer'))
    fetch.mockImplementation(async () => json(200, { archetypes: [] }))
    await loadCatalog('modern')
    expect(calls(fetch).at(-1)).toBe('GET /archetypes?format=modern')
  })

  it('handles the format changing while a rename waits for its answer', async () => {
    let format: 'modern' | 'pioneer' = 'modern'
    const fetch = stub(() => {
      format = 'pioneer'
      return lost()
    })
    seedCatalog('modern', [canonical(LIST[0]!)])
    const admin = useArchetypeAdmin(() => format)
    await rename(admin)
    // The new format has no list on screen yet, so a failed refresh is a failed load.
    await vi.waitFor(() => expect(admin.status.value).toBe('failed'))
    fetch.mockImplementation(async () => json(200, { archetypes: [] }))
    await loadCatalog('modern')
    expect(calls(fetch).at(-1)).toBe('GET /archetypes?format=modern')
  })

  it('offers every other listed archetype as a merge target', async () => {
    stub()
    const admin = useArchetypeAdmin(() => 'modern')
    await admin.load()
    expect(admin.targetsFor(LIST[0]!).map((a) => a.id)).toEqual([uid(2)])
  })

  it('forgets the list when private state is cleared', async () => {
    stub()
    const admin = useArchetypeAdmin(() => 'modern')
    await admin.load()
    clearPrivateState('unauthenticated')
    expect(admin.archetypes.value).toEqual([])
    expect(admin.status.value).toBe('loading')
  })
})

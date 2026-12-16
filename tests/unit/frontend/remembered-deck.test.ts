// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BootstrapResponse } from '../../../shared/contracts/bootstrap'
import type { Deck } from '../../../shared/contracts/decks'
import { initialDeck, rememberDeck } from '../../../src/composables/useRememberedDeck'
import { clearPrivateState } from '../../../src/composables/useSession'
import { bootstrapFixture, TEAM_API } from './session-fixture'

const deck = (id: string, archivedAt: string | null = null): Deck => ({
  id,
  name: `Deck ${id}`,
  format: 'pioneer',
  archetype: { id: 'a1', displayName: 'Rakdos Midrange' },
  owner: { membershipId: bootstrapFixture.viewer.membershipId, displayName: 'Sam' },
  archivedAt,
  hasMatches: false,
  version: 0,
})
const boot = (over: Partial<BootstrapResponse> = {}): BootstrapResponse => ({
  ...bootstrapFixture,
  decks: [deck('d1'), deck('d2')],
  ...over,
})
const key = `mt:last-deck:${bootstrapFixture.viewer.membershipId}`

beforeEach(() => localStorage.clear())
afterEach(() => vi.unstubAllGlobals())

describe('remembered deck', () => {
  it('preselects the server preference', () => {
    expect(initialDeck(boot({ rememberedDeckId: 'd2' }))).toMatchObject({
      reason: 'remembered',
      deck: { id: 'd2' },
    })
  })

  it('falls back to the local copy for this member', () => {
    localStorage.setItem(key, 'd1')
    localStorage.setItem('mt:last-deck:someone-else', 'd2')
    expect(initialDeck(boot())).toMatchObject({ reason: 'remembered', deck: { id: 'd1' } })
  })

  it('asks for a choice when the remembered deck is archived, and never substitutes', () => {
    localStorage.setItem(key, 'd9')
    expect(initialDeck(boot({ decks: [deck('d1'), deck('d9', '2026-12-01T00:00:00Z')] }))).toEqual({
      deck: null,
      reason: 'unavailable',
    })
  })

  it('asks when nothing is remembered', () => {
    expect(initialDeck(boot())).toEqual({ deck: null, reason: 'none' })
  })

  it('stores the choice locally and updates the preference without waiting for it', async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError('offline')
    })
    vi.stubGlobal('fetch', fetch)

    rememberDeck(boot(), 'd2')
    expect(localStorage.getItem(key)).toBe('d2')
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(`${TEAM_API}/me/preferences`)
    expect(init).toMatchObject({ method: 'PATCH', body: JSON.stringify({ lastDeckId: 'd2' }) })
  })

  it('forgets the local copy when private state is cleared', () => {
    localStorage.setItem(key, 'd1')
    localStorage.setItem('unrelated', 'kept')
    clearPrivateState('unauthenticated')
    expect(localStorage.getItem(key)).toBeNull()
    expect(localStorage.getItem('unrelated')).toBe('kept')
  })
})

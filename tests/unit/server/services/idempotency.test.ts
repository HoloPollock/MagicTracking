import { describe, expect, it } from 'vitest'
import { createDeckRequestSchema } from '../../../../shared/contracts/decks'
import { createMatchRequestSchema } from '../../../../shared/contracts/matches'
import { hashRequest } from '../../../../server/services/idempotency'

const deckId = '0b6f4c1e-2f53-4c1a-9a43-0d3e8d8f6a11'
const archetypeId = '5d0c7f0a-8f0e-4b7e-9d52-6b1f3a2c4e10'

// Stored hashes outlive a deploy: if one of these changes, a retry that spans the deploy gets a
// 409 instead of its saved match or deck. Don't just update the value.
describe('hashRequest is stable across releases', () => {
  it('match request', () => {
    const request = createMatchRequestSchema.omit({ idempotencyKey: true }).parse({
      deckId,
      opponent: { kind: 'known', archetypeId },
      result: { mode: 'games', games: ['W', 'L', 'W'], drawConfirmed: false },
      note: 'close “game 3”',
    })
    expect(hashRequest(request)).toBe(
      '0f491d000dfda3a3f628f6d7bffbbf0cada221c4d4b1f4e1fe12ce39d5d61d10',
    )
  })

  it('deck request', () => {
    const request = createDeckRequestSchema.omit({ idempotencyKey: true }).parse({
      name: 'Boros Burn',
      format: 'modern',
      archetypeId,
    })
    expect(hashRequest(request)).toBe(
      '81f67c0e5a7969fc5667810f0f40513c93a66a6d8c5acdbec9495faedbcf8d9e',
    )
  })
})

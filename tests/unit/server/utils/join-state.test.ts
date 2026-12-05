import { describe, expect, it } from 'vitest'
import { JOIN_STATE_TTL_SECONDS } from '../../../../shared/contracts/access'
import { readJoinState, signJoinState } from '../../../../server/utils/join-state'

const secret = 's'.repeat(32)
const id = '0b6f4c1e-2f53-4c1a-9a43-0d3e8d8f6a11'
const t0 = new Date('2026-12-05T00:00:00Z')
const at = (seconds: number) => new Date(t0.getTime() + seconds * 1000)

describe('join state', () => {
  it('round-trips the invite id within the lifetime, and holds no token', () => {
    const value = signJoinState(id, secret, t0)
    expect(value.startsWith(`${id}.`)).toBe(true)
    expect(readJoinState(value, secret, t0)).toBe(id)
    expect(readJoinState(value, secret, at(JOIN_STATE_TTL_SECONDS - 1))).toBe(id)
  })

  it('is invalid once expired, or when issued in the future', () => {
    const value = signJoinState(id, secret, t0)
    expect(readJoinState(value, secret, at(JOIN_STATE_TTL_SECONDS))).toBeNull()
    expect(readJoinState(value, secret, at(-60))).toBeNull()
  })

  it('rejects a missing, malformed, forged, or re-signed value', () => {
    const value = signJoinState(id, secret, t0)
    const [, iat, sig] = value.split('.')
    expect(readJoinState(undefined, secret, t0)).toBeNull()
    expect(readJoinState('', secret, t0)).toBeNull()
    expect(readJoinState(`${value}.extra`, secret, t0)).toBeNull()
    expect(readJoinState(value, 'other'.repeat(8), t0)).toBeNull()
    // Another invite id or a later issued-at under the old signature.
    expect(readJoinState(`${id.replace('0b', '0c')}.${iat}.${sig}`, secret, t0)).toBeNull()
    expect(readJoinState(`${id}.${Number(iat) + 300}.${sig}`, secret, t0)).toBeNull()
    expect(readJoinState(`${id}.${iat}.${sig!.slice(1)}`, secret, t0)).toBeNull()
  })
})

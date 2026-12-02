import { describe, expect, it } from 'vitest'
import { createRequestId } from '../../../../server/utils/request-id'

describe('createRequestId', () => {
  it('returns a URL-safe string', () => {
    const id = createRequestId()
    expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(encodeURIComponent(id)).toBe(id)
  })

  it('returns a different value on each call', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => createRequestId()))
    expect(ids.size).toBe(1000)
  })
})

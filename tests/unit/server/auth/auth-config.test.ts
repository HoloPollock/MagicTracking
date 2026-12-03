import { describe, expect, it } from 'vitest'
import { isLocalHttp, isTestModeEnabled } from '../../../../server/auth/auth'

describe('isLocalHttp (only plain-http localhost may drop the Secure cookie flag)', () => {
  it.each([
    ['http://localhost:5173', true],
    ['http://127.0.0.1:3000', true],
    ['http://[::1]:3000', true],
    ['https://localhost:5173', false],
    ['http://magictracking.example', false],
    ['https://magictracking.example', false],
    [undefined, false],
  ])('%s → %s', (url, expected) => {
    expect(isLocalHttp(url)).toBe(expected)
  })
})

describe('isTestModeEnabled', () => {
  it('needs AUTH_TEST_MODE=1 and a non-production NODE_ENV', () => {
    expect(isTestModeEnabled({ AUTH_TEST_MODE: '1', NODE_ENV: 'test' })).toBe(true)
    expect(isTestModeEnabled({ AUTH_TEST_MODE: '1', NODE_ENV: 'production' })).toBe(false)
    expect(isTestModeEnabled({ AUTH_TEST_MODE: 'true', NODE_ENV: 'test' })).toBe(false)
    expect(isTestModeEnabled({ NODE_ENV: 'test' })).toBe(false)
    expect(
      isTestModeEnabled({ AUTH_TEST_MODE: '1', NODE_ENV: 'test', VERCEL_ENV: 'preview' }),
    ).toBe(false)
  })
})

import { drizzle } from 'drizzle-orm/node-postgres'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAuth, isLocalHttp, isTestModeEnabled } from '../../../../server/auth/auth'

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

describe('Better Auth logger (#79 item 5: never log profiles or tokens)', () => {
  // The real config; drizzle.mock() never connects, and the logger needs no database.
  const auth = createAuth(drizzle.mock(), {
    AUTH_EMAIL_HMAC_KEY: 'unit-test-hmac-key-0123456789abcdef',
    BETTER_AUTH_URL: 'http://localhost:3000',
  })
  const email = 'qa-user@example.test'
  const token = 'ya29.fake-access-token-value'
  const profile = { id: '123', email, name: 'QA User', accessToken: token }

  // Better Auth calls `log(level, message, ...args)` (@better-auth/core env/logger); the inferred
  // type only mirrors our two-parameter wrapper, so widen it to pass the extra arguments.
  const log = auth.options.logger?.log as (
    level: string,
    message: string,
    ...args: unknown[]
  ) => void

  afterEach(() => vi.restoreAllMocks())

  it.each([
    ['debug', 'log'],
    ['info', 'info'],
    ['warn', 'warn'],
    ['error', 'error'],
  ] as const)('%s prints only the message via console.%s', (level, method) => {
    const methods = ['log', 'info', 'warn', 'error', 'debug'] as const
    const spies = Object.fromEntries(
      methods.map((m) => [m, vi.spyOn(console, m).mockImplementation(() => {})]),
    )
    log(level, 'sign-in failed', profile, token, { tokens: { token } })

    expect(spies[method]).toHaveBeenCalledOnce()
    expect(spies[method]).toHaveBeenCalledWith('[auth] sign-in failed')
    for (const m of methods) if (m !== method) expect(spies[m]).not.toHaveBeenCalled()
    // JSON, not String(): an object argument must show its contents, not [object Object].
    const output = JSON.stringify(methods.map((m) => spies[m]!.mock.calls))
    expect(output).not.toContain(email)
    expect(output).not.toContain(token)
    expect(output).not.toContain(profile.name)
  })
})

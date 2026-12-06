import { describe, expect, it } from 'vitest'
import { requireCronSecret } from '../../../../server/utils/cron-auth'
import { AppError } from '../../../../server/utils/errors'

const codeOf = (fn: () => void) => {
  try {
    fn()
    return 'ok'
  } catch (e) {
    return e instanceof AppError ? e.code : String(e)
  }
}

describe('requireCronSecret', () => {
  const secret = 'test-cron-secret-not-real'

  it('accepts exactly `Bearer <CRON_SECRET>`', () => {
    expect(codeOf(() => requireCronSecret(`Bearer ${secret}`, secret))).toBe('ok')
  })

  it('rejects a missing, wrong, differently sized, or unprefixed header with 401', () => {
    for (const header of [
      null,
      '',
      'Bearer wrong',
      `Bearer ${secret}x`,
      secret,
      `bearer ${secret}`,
    ]) {
      expect(codeOf(() => requireCronSecret(header, secret))).toBe('unauthenticated')
    }
  })

  it('refuses (503) when CRON_SECRET is unset or empty, whatever the header', () => {
    for (const unset of [undefined, '']) {
      expect(codeOf(() => requireCronSecret('Bearer ', unset))).toBe('unavailable')
      expect(codeOf(() => requireCronSecret(null, unset))).toBe('unavailable')
    }
  })
})

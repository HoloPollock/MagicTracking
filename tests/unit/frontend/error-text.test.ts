import { describe, expect, it } from 'vitest'
import { ERROR_CODES } from '../../../shared/contracts/errors'
import { ApiError } from '../../../src/lib/api'
import {
  CONNECTION_TEXT,
  FIELD_TEXT,
  RATE_LIMITED_TEXT,
  RETRY_TEXT,
  SERVER_TEXT,
  errorText,
  fieldErrorText,
  retryText,
} from '../../../src/lib/errorText'

const error = (code: string, status = 400) =>
  new ApiError(status, code as ApiError['code'], 'boom from the server')

const SHOWN = ['forbidden', 'not_found', 'in_use', 'stale_edit', 'invalid_result']

describe('errorText', () => {
  it.each(ERROR_CODES)('%s', (code) => {
    const expected = SHOWN.includes(code)
      ? 'boom from the server'
      : code === 'rate_limited'
        ? RATE_LIMITED_TEXT
        : SERVER_TEXT
    expect(errorText(error(code))).toBe(expected)
  })

  it('uses the connection text only for network failures', () => {
    expect(errorText(error('network_error', 0))).toBe(CONNECTION_TEXT)
    expect(errorText(error('bad_response', 502))).toBe(SERVER_TEXT)
  })

  it('never shows the message of an unknown code', () => {
    expect(errorText(error('teapot', 418))).toBe(SERVER_TEXT)
  })
})

describe('fieldErrorText', () => {
  it('replaces raw validator text', () => {
    for (const code of ['too_small', 'too_big', 'invalid_type', 'custom']) {
      expect(fieldErrorText({ code, message: 'Too small: expected string' })).toBe(FIELD_TEXT)
    }
  })

  it('keeps the server’s own domain messages', () => {
    const message = 'Choose an archetype from this deck’s format.'
    expect(fieldErrorText({ code: 'archetype_not_in_format', message })).toBe(message)
  })
})

describe('retryText', () => {
  it('says "check your connection" only for network failures', () => {
    expect(retryText(error('network_error', 0))).toBe(CONNECTION_TEXT)
    expect(retryText(error('internal', 500))).toBe(RETRY_TEXT)
    expect(retryText(error('rate_limited', 429))).toBe(RATE_LIMITED_TEXT)
  })
})

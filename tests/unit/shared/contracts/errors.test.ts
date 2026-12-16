import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  ERROR_CODES,
  ERROR_STATUS,
  errorBodySchema,
  type ErrorCode,
} from '../../../../shared/contracts/errors'

describe('errorBodySchema', () => {
  it('accepts a body without field errors', () => {
    const body = { error: { code: 'not_found', message: 'Match not found', requestId: 'req-1' } }
    expect(errorBodySchema.parse(body)).toEqual(body)
  })

  it('accepts a body with field errors', () => {
    const body = {
      error: {
        code: 'invalid_result',
        message: 'Check the games',
        requestId: 'req-2',
        fieldErrors: {
          'games.2': [{ code: 'game_after_match_decided', message: 'The match was already won' }],
          draws: [{ code: 'draw_confirmation_required', message: 'Confirm the draw' }],
        },
      },
    }
    expect(errorBodySchema.parse(body)).toEqual(body)
  })

  it('rejects an unknown code', () => {
    const result = errorBodySchema.safeParse({
      error: { code: 'teapot', message: 'no', requestId: 'req-3' },
    })
    expect(result.success).toBe(false)
  })

  it('rejects a missing or empty request ID', () => {
    expect(errorBodySchema.safeParse({ error: { code: 'internal', message: 'x' } }).success).toBe(
      false,
    )
    expect(
      errorBodySchema.safeParse({ error: { code: 'internal', message: 'x', requestId: '' } })
        .success,
    ).toBe(false)
  })

  it('rejects an empty list of field errors', () => {
    const result = errorBodySchema.safeParse({
      error: { code: 'validation_failed', message: 'x', requestId: 'r', fieldErrors: { name: [] } },
    })
    expect(result.success).toBe(false)
  })
})

describe('error code → HTTP status', () => {
  const expected: Record<ErrorCode, number> = {
    unauthenticated: 401,
    access_removed: 403,
    forbidden: 403,
    not_found: 404,
    validation_failed: 422,
    invalid_result: 422,
    stale_edit: 409,
    idempotency_conflict: 409,
    in_use: 409,
    team_required: 409,
    team_limit_reached: 409,
    rate_limited: 429,
    unavailable: 503,
    internal: 500,
  }

  it('covers exactly the closed set of codes', () => {
    expect([...ERROR_CODES].sort()).toEqual(Object.keys(expected).sort())
    expect(Object.keys(ERROR_STATUS).sort()).toEqual(Object.keys(expected).sort())
  })

  it.each(Object.entries(expected) as [ErrorCode, number][])('%s → %i', (code, status) => {
    expect(ERROR_STATUS[code]).toBe(status)
  })
})

describe('shared/contracts/errors.ts boundaries', () => {
  it('imports nothing except zod', () => {
    const source = readFileSync(
      new URL('../../../../shared/contracts/errors.ts', import.meta.url),
      'utf8',
    )
    const specifiers = [...source.matchAll(/(?:import|export)[^'"]*from\s+['"]([^'"]+)['"]/g)].map(
      (m) => m[1],
    )
    expect(specifiers).toEqual(['zod'])
  })
})

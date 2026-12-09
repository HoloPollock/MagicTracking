import { describe, expect, it } from 'vitest'
import { ERROR_CODES, errorBodySchema } from '../../../../shared/contracts/errors'
import { AppError, INTERNAL_ERROR_MESSAGE, toErrorResponse } from '../../../../server/utils/errors'

const dbMessage = 'duplicate key value violates unique constraint "decks_team_name_uq"'

describe('AppError', () => {
  it('carries code, message, and field errors', () => {
    const err = new AppError('stale_edit', 'This match changed since you opened it', {
      fieldErrors: { version: [{ code: 'stale', message: 'Reload to see the latest' }] },
    })
    expect(err).toBeInstanceOf(Error)
    expect(err.code).toBe('stale_edit')
    expect(err.fieldErrors?.version).toHaveLength(1)
  })
})

describe('toErrorResponse', () => {
  it('returns the AppError code, status, message, and field errors', () => {
    const fieldErrors = { 'games.0.result': [{ code: 'required', message: 'Pick a result' }] }
    const res = toErrorResponse(
      new AppError('invalid_result', 'Check the games', { fieldErrors }),
      'req-1',
    )
    expect(res).toEqual({
      status: 422,
      body: {
        error: {
          code: 'invalid_result',
          message: 'Check the games',
          requestId: 'req-1',
          fieldErrors,
        },
      },
    })
  })

  it('omits fieldErrors when there are none', () => {
    const res = toErrorResponse(
      new AppError('forbidden', 'Not your match', { fieldErrors: {} }),
      'r',
    )
    expect(res.body.error).not.toHaveProperty('fieldErrors')
  })

  it('drops fields with an empty problem list so the body stays schema-valid', () => {
    const problem = { code: 'required', message: 'Pick a deck' }
    const res = toErrorResponse(
      new AppError('validation_failed', 'Check the form', {
        fieldErrors: { name: [], deckId: [problem] },
      }),
      'r',
    )
    expect(res.body.error.fieldErrors).toEqual({ deckId: [problem] })
    expect(errorBodySchema.safeParse(res.body).success).toBe(true)

    const allEmpty = toErrorResponse(
      new AppError('validation_failed', 'x', { fieldErrors: { name: [] } }),
      'r',
    )
    expect(allEmpty.body.error).not.toHaveProperty('fieldErrors')
  })

  it('turns an unknown Error into a generic internal error without leaking the DB message', () => {
    const res = toErrorResponse(new Error(dbMessage), 'req-2')
    expect(res).toEqual({
      status: 500,
      body: { error: { code: 'internal', message: INTERNAL_ERROR_MESSAGE, requestId: 'req-2' } },
    })
    expect(JSON.stringify(res)).not.toContain('duplicate key')
    expect(JSON.stringify(res)).not.toContain('decks_team_name_uq')
  })

  it('does not leak the cause of an AppError', () => {
    const res = toErrorResponse(
      new AppError('idempotency_conflict', 'This save was already used for a different match', {
        cause: new Error(dbMessage),
      }),
      'req-3',
    )
    expect(res.status).toBe(409)
    expect(JSON.stringify(res)).not.toContain('duplicate key')
  })

  it('uses the design system’s fixed text for internal errors (#288)', () => {
    expect(INTERNAL_ERROR_MESSAGE).toBe('Something went wrong on our side. Try again in a moment.')
  })

  it('keeps internal AppError messages private', () => {
    const res = toErrorResponse(new AppError('internal', `query failed: ${dbMessage}`), 'req-4')
    expect(res.body.error.message).toBe(INTERNAL_ERROR_MESSAGE)
    expect(JSON.stringify(res)).not.toContain('duplicate key')
  })

  it.each([['a string'], [null], [undefined], [{ message: dbMessage }], [42]])(
    'handles a non-Error thrown value (%j)',
    (value) => {
      const res = toErrorResponse(value, 'req-5')
      expect(res.status).toBe(500)
      expect(res.body.error.code).toBe('internal')
      expect(JSON.stringify(res)).not.toContain('duplicate key')
    },
  )

  it.each(ERROR_CODES.map((c) => [c]))(
    'includes the request ID and a schema-valid body for %s',
    (code) => {
      const res = toErrorResponse(new AppError(code, 'message'), 'req-for-' + code)
      expect(res.body.error.requestId).toBe('req-for-' + code)
      expect(errorBodySchema.safeParse(res.body).success).toBe(true)
    },
  )
})

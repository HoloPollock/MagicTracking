import {
  ERROR_STATUS,
  type ErrorBody,
  type ErrorCode,
  type FieldErrors,
} from '../../shared/contracts/errors'

/** Message for every `internal` error. Real details go to logs, never to the client. */
export const INTERNAL_ERROR_MESSAGE = 'Something went wrong on our side. Please try again.'

/** An expected, client-safe failure. Its message is shown to the user. */
export class AppError extends Error {
  readonly code: ErrorCode
  readonly fieldErrors: FieldErrors | undefined

  constructor(
    code: ErrorCode,
    message: string,
    options: { fieldErrors?: FieldErrors; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'AppError'
    this.code = code
    this.fieldErrors = options.fieldErrors
  }

  get status(): number {
    return ERROR_STATUS[this.code]
  }
}

export interface ErrorResponse {
  status: number
  body: ErrorBody
}

/**
 * Turn anything thrown during a request into the public error response.
 * Only `AppError` messages reach the client; any other value (including database
 * errors) becomes a generic `internal` error. `internal` AppErrors are generic too.
 */
export function toErrorResponse(err: unknown, requestId: string): ErrorResponse {
  if (err instanceof AppError && err.code !== 'internal') {
    const fieldErrors =
      err.fieldErrors && Object.keys(err.fieldErrors).length > 0 ? err.fieldErrors : undefined
    return {
      status: err.status,
      body: {
        error: {
          code: err.code,
          message: err.message,
          requestId,
          ...(fieldErrors ? { fieldErrors } : {}),
        },
      },
    }
  }
  return {
    status: ERROR_STATUS.internal,
    body: { error: { code: 'internal', message: INTERNAL_ERROR_MESSAGE, requestId } },
  }
}

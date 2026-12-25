import {
  ERROR_STATUS,
  type ErrorBody,
  type ErrorCode,
  type FieldErrors,
} from '../../shared/contracts/errors'

/** Message for every `internal` error. Real details go to logs, never to the client. */
export const INTERNAL_ERROR_MESSAGE = 'Something went wrong on our side. Try again in a moment.'

/** `not_found` for a deck, match, or season that is missing or outside the viewer's team (DESIGN_SYSTEM §8). */
export const notFound = (what: 'deck' | 'match' | 'season') =>
  new AppError('not_found', `We can’t find that ${what}. It may have been deleted.`)

/** The 404 for an API route that does not exist, or is switched off (a flag or test mode). */
export const noSuchRoute = () => new AppError('not_found', 'No such API route')

/** An expected, client-safe failure. Its message is shown to the user. */
export class AppError extends Error {
  readonly code: ErrorCode
  /** HTTP status; h3 reads it when the error is wrapped in an `HTTPError`. */
  readonly status: number
  readonly fieldErrors: FieldErrors | undefined

  constructor(
    code: ErrorCode,
    message: string,
    options: { fieldErrors?: FieldErrors; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'AppError'
    this.code = code
    this.status = ERROR_STATUS[code]
    this.fieldErrors = options.fieldErrors
  }
}

/** A 422 `validation_failed` with one field error. */
export const fieldError = (path: string, code: string, message: string) =>
  new AppError('validation_failed', message, { fieldErrors: { [path]: [{ code, message }] } })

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
    // Fields with no problems are dropped: the contract requires at least one per field.
    const fieldErrors = Object.fromEntries(
      Object.entries(err.fieldErrors ?? {}).filter(([, problems]) => problems.length > 0),
    )
    return {
      status: err.status,
      body: {
        error: {
          code: err.code,
          message: err.message,
          requestId,
          ...(Object.keys(fieldErrors).length > 0 ? { fieldErrors } : {}),
        },
      },
    }
  }
  return {
    status: ERROR_STATUS.internal,
    body: { error: { code: 'internal', message: INTERNAL_ERROR_MESSAGE, requestId } },
  }
}

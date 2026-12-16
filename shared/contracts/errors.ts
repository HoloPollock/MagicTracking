import { z } from 'zod'

/**
 * Public API error format shared by the server and the frontend fetch wrapper.
 * BACKEND_ARCHITECTURE §8: stable codes, optional field errors, and a request ID.
 */

export const ERROR_CODES = [
  'unauthenticated',
  'access_removed',
  'forbidden',
  'not_found',
  'validation_failed',
  'invalid_result',
  'stale_edit',
  'idempotency_conflict',
  /** The record is still referenced (for example a deck with matches); archive it instead. */
  'in_use',
  /** An old unprefixed route called by someone in several teams; use `/teams/:teamId/…`. */
  'team_required',
  /** `POST /teams` by someone already in 3 teams they created (MULTI_TEAM §1). */
  'team_limit_reached',
  'rate_limited',
  /** A dependency such as the database is unreachable; retry later. */
  'unavailable',
  'internal',
] as const

export const errorCodeSchema = z.enum(ERROR_CODES)
export type ErrorCode = z.infer<typeof errorCodeSchema>

/** HTTP status for each error code. The server never picks a status any other way. */
export const ERROR_STATUS = {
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
} as const satisfies Record<ErrorCode, number>

/** One problem with one input field. Field codes are open (for example `draw_confirmation_required`). */
export const fieldErrorSchema = z.object({
  code: z.string().min(1),
  message: z.string(),
})
export type FieldError = z.infer<typeof fieldErrorSchema>

/** Field path (for example `games.1.result`) → its problems. */
export const fieldErrorsSchema = z.record(z.string().min(1), z.array(fieldErrorSchema).min(1))
export type FieldErrors = z.infer<typeof fieldErrorsSchema>

export const errorBodySchema = z.object({
  error: z.object({
    code: errorCodeSchema,
    message: z.string(),
    requestId: z.string().min(1),
    fieldErrors: fieldErrorsSchema.optional(),
  }),
})
export type ErrorBody = z.infer<typeof errorBodySchema>

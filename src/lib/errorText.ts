import type { FieldError } from '../../shared/contracts/errors'
import type { ApiError } from './api'

/** DESIGN_SYSTEM §8 "Fixed error text": people never see raw codes or validator text. */
export const CONNECTION_TEXT = 'Check your connection and try again.'
export const RATE_LIMITED_TEXT = 'You’re going a bit fast. Wait a minute, then try again.'
export const SERVER_TEXT = 'Something went wrong on our side. Try again in a moment.'
export const FIELD_TEXT = 'Check this field and try again.'
export const RETRY_TEXT = 'Try again. If it keeps failing, reload the page.'

/** The only codes whose server message is written for people. */
const SHOWN_CODES: ReadonlySet<string> = new Set([
  'forbidden',
  'not_found',
  'in_use',
  'stale_edit',
  'invalid_result',
])

/** Zod's issue codes: their messages are raw validator text (server/utils/validate.ts). */
const VALIDATOR_CODES: ReadonlySet<string> = new Set([
  'invalid_type',
  'too_big',
  'too_small',
  'invalid_format',
  'not_multiple_of',
  'unrecognized_keys',
  'invalid_union',
  'invalid_key',
  'invalid_element',
  'invalid_value',
  'custom',
])

/** Display text for a failed request. */
export function errorText(error: ApiError): string {
  if (error.code === 'network_error') return CONNECTION_TEXT
  if (error.code === 'rate_limited') return RATE_LIMITED_TEXT
  return SHOWN_CODES.has(error.code) ? error.message : SERVER_TEXT
}

/** Display text for one field problem: the server's own domain messages, never validator text. */
export function fieldErrorText(problem: FieldError): string {
  return VALIDATOR_CODES.has(problem.code) ? FIELD_TEXT : problem.message
}

/** Body text for failures whose title already says what failed. */
export function retryText(error: ApiError): string {
  if (error.code === 'rate_limited') return RATE_LIMITED_TEXT
  return error.code === 'network_error' ? CONNECTION_TEXT : RETRY_TEXT
}

/** The alert over a form with invalid fields: "Check 2 fields", "Choose a format and name the deck." */
export function summarizeFields(asks: readonly string[]) {
  const text = asks.length > 1 ? `${asks.slice(0, -1).join(', ')} and ${asks.at(-1)}` : asks[0]!
  return {
    title: `Check ${asks.length} field${asks.length > 1 ? 's' : ''}`,
    text: `${text[0]!.toUpperCase()}${text.slice(1)}.`,
  }
}

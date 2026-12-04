import type { H3Event } from 'nitro/h3'
import type { z } from 'zod'
import type { FieldErrors } from '../../shared/contracts/errors'
import { AppError } from './errors'

/** 422 `validation_failed` naming each failing path and Zod's code, never the submitted value. */
function toValidationError(error: z.core.$ZodError): AppError {
  const fieldErrors: FieldErrors = {}
  for (const issue of error.issues) {
    const path = issue.path.join('.') || 'body'
    ;(fieldErrors[path] ??= []).push({ code: issue.code, message: issue.message })
  }
  return new AppError('validation_failed', 'Check the highlighted fields.', { fieldErrors })
}

/** Validate the query string. A repeated parameter keeps its last value. */
export function readQuery<T extends z.ZodType>(event: H3Event, schema: T): z.infer<T> {
  const result = schema.safeParse(Object.fromEntries(event.url.searchParams))
  if (!result.success) throw toValidationError(result.error)
  return result.data
}

const tooLarge = () => new AppError('validation_failed', 'The request is too large.')

/** The body as text, refusing (and cancelling the stream) once it passes `maxBytes`. */
async function readLimitedText(request: Request, maxBytes: number): Promise<string> {
  if (Number(request.headers.get('content-length') ?? 0) > maxBytes) throw tooLarge()
  if (!request.body) return ''
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel()
      throw tooLarge()
    }
    chunks.push(value)
  }
  return new TextDecoder().decode(Buffer.concat(chunks))
}

/**
 * Read and validate a JSON body. A non-JSON content type, a body over `maxBytes`, invalid JSON, or a schema mismatch is
 * 422 `validation_failed`; field errors name the path and Zod's code, never the submitted value.
 */
export async function readJsonBody<T extends z.ZodType>(
  event: H3Event,
  schema: T,
  maxBytes = 16 * 1024,
): Promise<z.infer<T>> {
  // A cross-site form or `text/plain` request is a "simple" request with no preflight; refuse it.
  const contentType = event.req.headers.get('content-type') ?? ''
  if (!/^application\/json\s*(;|$)/i.test(contentType)) {
    throw new AppError('validation_failed', 'Send the request body as JSON.')
  }
  const text = await readLimitedText(event.req, maxBytes)
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new AppError('validation_failed', 'The request body must be JSON.')
  }
  const result = schema.safeParse(json)
  if (result.success) return result.data
  throw toValidationError(result.error)
}

// Also imported here, not only by main.ts, so the bundler puts it in the shared chunk with the
// contracts, ahead of them; an entry-only import would run after every chunk it imports (#240).
import './zod-config'
import { readonly, ref } from 'vue'
import type { z } from 'zod'
import { errorBodySchema, type ErrorCode, type FieldErrors } from '../../shared/contracts/errors'
import { parseResponse } from './newerResponse'

/** How long a page waits for data before it shows its failure message. */
export const LOAD_TIMEOUT_MS = 15_000

/** Client-side failures that never came from the API's error format. */
export type ClientErrorCode = 'network_error' | 'bad_response'

export class ApiError extends Error {
  override name = 'ApiError'

  constructor(
    /** HTTP status, or 0 when no response arrived. */
    readonly status: number,
    readonly code: ErrorCode | ClientErrorCode,
    message: string,
    readonly requestId?: string,
    readonly fieldErrors?: FieldErrors,
  ) {
    super(message)
  }
}

/** The write got no answer, or an unreadable one, so the server may have saved it anyway. */
export const mayHaveSaved = (error: ApiError) =>
  error.code === 'network_error' || error.code === 'bad_response'

export interface ApiRequestOptions<S extends z.ZodType> {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  /** Validates a successful response body. */
  schema: S
  /** Aborting rejects with the signal's reason (an AbortError by default), never an ApiError. */
  signal?: AbortSignal
  /** Gives up after this many milliseconds with `network_error`, so a hung request can't hold a pending state forever. */
  timeoutMs?: number
}

/** The caller's signal plus an optional timeout. Hand-rolled because `AbortSignal.any` is missing before Safari 17.4. */
function withTimeout(signal: AbortSignal | undefined, timeoutMs: number | undefined) {
  if (timeoutMs === undefined) return signal
  const timeout = AbortSignal.timeout(timeoutMs)
  if (!signal) return timeout
  const combined = new AbortController()
  for (const s of [signal, timeout]) {
    if (s.aborted) combined.abort(s.reason)
    else s.addEventListener('abort', () => combined.abort(s.reason), { once: true })
  }
  return combined.signal
}

type AuthFailureCode = 'unauthenticated' | 'access_removed'
/** `team` is the team a team-scoped request was for, so a late answer for another team is told apart. */
let authFailureHandler: ((code: AuthFailureCode, team?: string) => void) | undefined

/** Called whenever any request finds the session gone or team access removed. */
export function setAuthFailureHandler(handler: typeof authFailureHandler) {
  authFailureHandler = handler
}

/** Ends the session or team access the same way a failed request does (sign-in or access-required). */
export function reportAuthFailure(code: AuthFailureCode, team?: string) {
  authFailureHandler?.(code, team)
}

let routeTeam: () => string | undefined = () => undefined

/** Where team-scoped paths read the team from: the router installs the current route's `:teamId`. */
export function setRouteTeam(source: typeof routeTeam) {
  routeTeam = source
}

/**
 * `/teams/<teamId><path>` for a team-scoped endpoint, with the team taken from the current route,
 * never from module state, so a request can't go to another team than its page (MULTI_TEAM §8).
 */
export function teamPath(path: string, teamId = routeTeam()): string {
  if (!teamId) throw new Error(`No team in the route for ${path}`)
  return `/teams/${encodeURIComponent(teamId)}${path}`
}

const writes = new Set<Promise<unknown>>()
const pending = ref(0)
/** How many writes are in flight: the team switcher is disabled while any is (MULTI_TEAM §8). */
export const writesPending = readonly(pending)

/** Resolves once every write in flight now has settled, whatever its outcome. */
export function writesSettled(): Promise<unknown> {
  return Promise.allSettled([...writes])
}

function fail(error: ApiError, path: string): never {
  if (error.code === 'unauthenticated' || error.code === 'access_removed') {
    const team = /^\/teams\/([^/?]+)\//.exec(path)?.[1]
    reportAuthFailure(error.code, team && decodeURIComponent(team))
  }
  throw error
}

const badResponse = (status: number) =>
  new ApiError(status, 'bad_response', 'The server sent an unexpected response. Try again.')

/** Same-origin JSON request to `/api/v1<path>`. Throws ApiError on any failure except an abort. */
export function apiRequest<S extends z.ZodType>(
  path: string,
  options: ApiRequestOptions<S>,
): Promise<z.infer<S>> {
  const request = send(path, options)
  // A team switch waits for writes, so the user always sees whether one saved (MULTI_TEAM §8).
  if ((options.method ?? 'GET') !== 'GET') {
    writes.add(request)
    pending.value = writes.size
    void request
      .catch(() => undefined)
      .finally(() => {
        writes.delete(request)
        pending.value = writes.size
      })
  }
  return request
}

async function send<S extends z.ZodType>(
  path: string,
  { method = 'GET', body, schema, signal, timeoutMs }: ApiRequestOptions<S>,
): Promise<z.infer<S>> {
  const fetchSignal = withTimeout(signal, timeoutMs)
  let json: unknown
  let res: Response
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? null : JSON.stringify(body),
      signal: fetchSignal ?? null,
    })
    // Empty or non-JSON bodies (an HTML error page, a 204) leave json undefined.
    json = await res.json().catch((e: unknown) => {
      if (fetchSignal?.aborted) throw e
      return undefined
    })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new ApiError(
      0,
      'network_error',
      "Couldn't reach the server. Check your connection and try again.",
    )
  }
  // A caller that aborted after the body arrived must still never get data.
  signal?.throwIfAborted()

  if (!res.ok) {
    const parsed = errorBodySchema.safeParse(json)
    // An edge layer can answer an expired session with a non-API 401 page.
    if (!parsed.success && res.status === 401) {
      fail(new ApiError(401, 'unauthenticated', 'Sign in to continue.'), path)
    }
    // The Vercel Firewall does the rate limiting, with its own 429 body.
    if (!parsed.success && res.status === 429) {
      throw new ApiError(429, 'rate_limited', 'Too many requests.')
    }
    if (!parsed.success) throw badResponse(res.status)
    const { code, message, requestId, fieldErrors } = parsed.data.error
    fail(new ApiError(res.status, code, message, requestId, fieldErrors), path)
  }

  const parsed = parseResponse(schema, json)
  if (!parsed.success) throw badResponse(res.status)
  return parsed.data
}

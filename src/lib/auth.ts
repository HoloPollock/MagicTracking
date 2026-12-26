import { ApiError } from './api'

export type Provider = 'google' | 'discord'

export const providerLabels: Record<Provider, string> = { google: 'Google', discord: 'Discord' }

/**
 * The browser side of sign-in, kept behind one object so tests can stub it. Calls Better Auth's
 * default HTTP endpoints; the server holds every provider secret and sets the session cookie.
 */
export const authClient = {
  async signIn(provider: Provider, callbackURL: string): Promise<void> {
    const res = await fetch('/api/auth/sign-in/social', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, callbackURL }),
    })
    const body: unknown = await res.json().catch(() => undefined)
    const url = (body as { url?: unknown } | undefined)?.url
    if (!res.ok || typeof url !== 'string') throw new Error('Sign-in could not start')
    window.location.assign(url)
  },

  async signOut(): Promise<void> {
    const res = await fetch('/api/auth/sign-out', {
      method: 'POST',
      credentials: 'same-origin',
      signal: AbortSignal.timeout(15_000),
    }).catch(() => {
      throw new ApiError(0, 'network_error', 'Sign-out got no answer')
    })
    if (res.ok) return
    const code = res.status === 429 ? 'rate_limited' : 'bad_response'
    throw new ApiError(res.status, code, 'Sign-out was refused')
  },
}

/*
 * The provider a sign-in last started with, for this tab only. The server's `provider_conflict`
 * doesn't say which provider the account uses; with two providers it's the one not pressed.
 * Storage can be blocked (private mode), so both calls tolerate failure.
 */
const ATTEMPT_KEY = 'mt:sign-in-provider'
export function rememberAttempt(provider: Provider) {
  try {
    sessionStorage.setItem(ATTEMPT_KEY, provider)
  } catch {
    // Without it, the conflict message just can't name the provider.
  }
}
export function lastAttempt(): Provider | null {
  try {
    const value = sessionStorage.getItem(ATTEMPT_KEY)
    return value === 'google' || value === 'discord' ? value : null
  } catch {
    return null
  }
}

/*
 * The team an invite sign-in is joining, for this tab only: it tells the join page it's back from
 * the provider and names the team on "Joining <team>…". Never the token (that never leaves memory).
 */
const JOINING_KEY = 'mt:joining-team'
export function rememberJoining(teamName: string) {
  try {
    sessionStorage.setItem(JOINING_KEY, teamName)
  } catch {
    // Without it, the page back from the provider asks for the invite link again.
  }
}
/** Read once: a later visit to /join is not a return from the provider. */
export function takeJoining(): string | null {
  try {
    const value = sessionStorage.getItem(JOINING_KEY)
    sessionStorage.removeItem(JOINING_KEY)
    return value
  } catch {
    return null
  }
}

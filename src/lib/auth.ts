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
    await fetch('/api/auth/sign-out', { method: 'POST', credentials: 'same-origin' })
  },
}

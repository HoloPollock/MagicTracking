/**
 * Trusted-origin check for cookie-authenticated mutations (BACKEND_ARCHITECTURE §6). `Origin`
 * must be the app's own origin. Without one, only a browser-attested `Sec-Fetch-Site:
 * same-origin` passes. Anything else, including a missing app origin, is refused (fails closed).
 */
export function isSameOriginRequest(headers: Headers, appUrl: string | undefined): boolean {
  if (!appUrl) return false
  let appOrigin: string
  try {
    appOrigin = new URL(appUrl).origin
  } catch {
    return false
  }
  const origin = headers.get('origin')
  if (origin !== null) return origin === appOrigin
  return headers.get('sec-fetch-site') === 'same-origin'
}

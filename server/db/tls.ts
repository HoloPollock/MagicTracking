// pg 8 treats these sslmodes as verify-full (with a warning); pg 9 weakens them to unverified TLS (#387).
const WEAK_SSLMODE = /([?&]sslmode=)(?:require|prefer|verify-ca)(?=&|#|$)/g

/** Returns the URL with a weak `sslmode` pinned to `verify-full`; everything else is left byte-for-byte. */
export function withVerifiedTls(url: string): string {
  const query = url.indexOf('?')
  if (query === -1) return url
  return url.slice(0, query) + url.slice(query).replace(WEAK_SSLMODE, '$1verify-full')
}

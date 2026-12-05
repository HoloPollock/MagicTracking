/** Copies text with the async Clipboard API; rejects where it's unavailable or refused. */
export function copyText(text: string): Promise<void> {
  if (!navigator.clipboard) return Promise.reject(new Error('Clipboard unavailable'))
  return navigator.clipboard.writeText(text)
}

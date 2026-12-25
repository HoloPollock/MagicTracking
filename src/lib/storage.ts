/** The only place that touches localStorage. Never holds tokens, names, or anything typed. */
export const localStore = {
  get(key: string): string | null {
    try {
      return window.localStorage.getItem(key)
    } catch {
      return null // storage blocked (private mode, policy): behave as empty
    }
  },
  set(key: string, value: string) {
    try {
      window.localStorage.setItem(key, value)
    } catch {
      // A missed local copy only costs picking the same things once more.
    }
  },
  removeByPrefix(prefix: string) {
    try {
      for (const key of Object.keys(window.localStorage)) {
        if (key.startsWith(prefix)) window.localStorage.removeItem(key)
      }
    } catch {
      // Nothing stored, so nothing to clear.
    }
  },
}

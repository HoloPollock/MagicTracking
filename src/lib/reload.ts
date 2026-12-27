function forgetFailedModulesInSafari() {
  for (const { href } of document.querySelectorAll<HTMLLinkElement>('link[rel=modulepreload]')) {
    void fetch(href).catch(() => {})
  }
}

export function reloadWithFreshCode() {
  forgetFailedModulesInSafari()
  window.location.reload()
}

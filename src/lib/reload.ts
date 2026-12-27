function forgetFailedModulesInSafari() {
  for (const { href } of document.querySelectorAll<HTMLLinkElement>('link[as=script]')) {
    void fetch(href).catch(() => {})
  }
}

export function reloadWithFreshCode() {
  forgetFailedModulesInSafari()
  window.location.reload()
}

export function openWithFreshCode(address: string) {
  forgetFailedModulesInSafari()
  window.location.assign(address)
}

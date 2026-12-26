export function focusMainIfLost() {
  if (document.activeElement === document.body) document.getElementById('main')?.focus()
}

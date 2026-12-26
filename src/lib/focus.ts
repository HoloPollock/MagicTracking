/** Gives focus to the page's main area when nothing on the page has it. */
export function focusMainIfLost() {
  if (document.activeElement === document.body) document.getElementById('main')?.focus()
}

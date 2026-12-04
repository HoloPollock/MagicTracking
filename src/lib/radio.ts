const ARROWS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']

/**
 * Arrow keys on a two-option radiogroup (roving tabindex): `toggle` selects the other option and
 * returns its value, and focus follows to the option with that `data-value`.
 */
export function onToggleRadioKey(event: KeyboardEvent, toggle: () => string) {
  if (!ARROWS.includes(event.key)) return
  event.preventDefault()
  const value = toggle()
  const group = event.currentTarget as HTMLElement
  group.querySelector<HTMLElement>(`[data-value="${value}"]`)?.focus()
}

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

/** Arrow keys on a radiogroup of any size: moves to the next or previous value, wrapping. */
export function onRadioGroupKey(
  event: KeyboardEvent,
  values: readonly string[],
  current: string,
  select: (value: string) => void,
) {
  if (!ARROWS.includes(event.key)) return
  event.preventDefault()
  const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1
  const next = values[(values.indexOf(current) + step + values.length) % values.length]!
  select(next)
  const group = event.currentTarget as HTMLElement
  group.querySelector<HTMLElement>(`[data-value="${next}"]`)?.focus()
}

/**
 * Keys on a listbox option in a sheet: Enter or Space chooses it, and Up, Down, Home and End move
 * focus between the options (listbox pattern).
 */
export function onOptionKey(event: KeyboardEvent, choose: () => void) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    choose()
  } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    event.preventDefault()
    const el = event.currentTarget as HTMLElement
    const target = {
      ArrowDown: el.nextElementSibling,
      ArrowUp: el.previousElementSibling,
      Home: el.parentElement?.firstElementChild,
      End: el.parentElement?.lastElementChild,
    }[event.key]
    ;(target as HTMLElement | null | undefined)?.focus()
  }
}

import { nextTick, onBeforeUnmount, type Ref } from 'vue'

interface DialogOptions {
  /** What gets focus when the dialog opens. */
  first: () => { focus(): void } | null | undefined
  /** While true, nothing closes the dialog, so a failed save is always seen. */
  saving?: () => boolean
  /** Runs on every try to close. Returns true to stay open, having asked about unsaved changes. */
  ask?: () => boolean
  /** Runs on every close, before focus goes back. */
  onClose?: () => void
  /** Gets focus on close if the opener has left the page; the page's main area by default. */
  fallback?: () => HTMLElement | null
  /** Whether tapping outside closes it. Off for confirmations and for content that closing loses. */
  tapOutside?: boolean
}

/** Every modal `<dialog>`'s opening, closing, and focus. Bind `on` to the dialog with `v-on`. */
export function useDialog(
  dialog: Readonly<Ref<HTMLDialogElement | null>>,
  {
    first,
    saving = () => false,
    ask = () => false,
    onClose,
    fallback = () => document.getElementById('main'),
    tapOutside = false,
  }: DialogOptions,
) {
  let shown = false
  let opener: HTMLElement | null = null
  let focused: HTMLElement | null = null
  let pressedOutside = false

  /** `event` is the click that opened it; without one, the caller returns focus itself. */
  async function open(event?: Event) {
    if (event) opener = event.currentTarget as HTMLElement
    shown = true
    if (!dialog.value?.open) dialog.value?.showModal()
    await nextTick()
    first()?.focus()
  }

  function close() {
    if (saving() || ask()) return
    shown = false
    dialog.value?.close()
    onClose?.()
    if (opener) (opener.isConnected ? opener : fallback())?.focus()
  }

  onBeforeUnmount(() => {
    shown = false
    dialog.value?.close()
  })

  const on = {
    cancel(event: Event) {
      event.preventDefault()
      close()
    },
    /** A second Esc closes a native dialog even when cancel is prevented: reopen it, then decide. */
    close() {
      if (!shown || dialog.value?.open) return
      const last = focused
      dialog.value?.showModal()
      if (!saving()) return close()
      // Safari doesn't focus a clicked button. Without this, focus would land on the first control,
      // which may be Close, where the next Enter would dismiss a failure.
      const target =
        last?.isConnected && !last.matches(':disabled')
          ? last
          : dialog.value?.querySelector<HTMLElement>('button[aria-busy]')
      target?.focus()
    },
    focusin(event: FocusEvent) {
      focused = event.target as HTMLElement
    },
    /** The browser also moves focus out as it closes the dialog; that isn't the user leaving. */
    focusout() {
      if (dialog.value?.open) focused = null
    },
    pointerdown(event: PointerEvent) {
      pressedOutside = event.target === dialog.value
    },
    /** A drag that starts in a field and ends outside is not a tap outside. */
    click(event: MouseEvent) {
      if (tapOutside && pressedOutside && event.target === dialog.value) close()
      pressedOutside = false
    },
  }

  return { open, close, on }
}

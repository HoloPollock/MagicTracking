// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'
import { useDialog } from '../../../src/composables/useDialog'

enableAutoUnmount(afterEach)
afterEach(() => (document.body.innerHTML = ''))

/** A page with an opener and a dialog whose buttons are Close, Save, and Cancel (first focus). */
function mountPage(options: { tapOutside?: boolean; ask?: () => boolean } = {}) {
  const onClose = vi.fn()
  const w = mount(
    defineComponent({
      setup() {
        const dialog = ref<HTMLDialogElement | null>(null)
        const cancel = ref<HTMLButtonElement | null>(null)
        const saving = ref(false)
        const opener = ref(true)
        const modal = useDialog(dialog, {
          first: () => cancel.value,
          saving: () => saving.value,
          onClose,
          ...options,
        })
        return { dialog, cancel, saving, opener, ...modal }
      },
      template: `
        <main id="main" tabindex="-1"></main>
        <button v-if="opener" id="opener" @click="open">Open</button>
        <dialog ref="dialog" v-on="on">
          <button id="x">Close</button>
          <form id="form" tabindex="-1" :aria-busy="saving || undefined">
            <button id="save" type="button" :aria-busy="saving || undefined">Save</button>
          </form>
          <button id="delete" :disabled="saving">Delete</button>
          <button id="cancel" ref="cancel">Cancel</button>
        </dialog>`,
    }),
    { attachTo: document.body },
  )
  const el = w.get('dialog').element as HTMLDialogElement
  return {
    w,
    el,
    onClose,
    open: () => w.get('#opener').trigger('click'),
    /** What a second Esc does: the browser closes the dialog without asking. */
    async nativeClose() {
      el.close()
      await w.get('dialog').trigger('close')
    },
    tap: async (from: string) => {
      await w.get(from).trigger('pointerdown')
      await w.get('dialog').trigger('click')
    },
  }
}
const focusedId = () => document.activeElement?.id

describe('useDialog', () => {
  it('opens on its first control, and Esc closes it and returns focus to the opener', async () => {
    const { w, el, open, onClose } = mountPage()
    await open()
    expect(el.open).toBe(true)
    expect(focusedId()).toBe('cancel')

    const esc = new Event('cancel', { cancelable: true })
    el.dispatchEvent(esc)
    await nextTick()
    expect(esc.defaultPrevented).toBe(true)
    expect(el.open).toBe(false)
    expect(onClose).toHaveBeenCalledOnce()
    expect(focusedId()).toBe('opener')
    await w.get('dialog').trigger('close') // the browser's own event for that same close
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('treats a native close when idle like any other close', async () => {
    const { el, open, nativeClose, onClose } = mountPage()
    await open()
    await nativeClose()
    expect(el.open).toBe(false)
    expect(onClose).toHaveBeenCalledOnce()
    expect(focusedId()).toBe('opener')
  })

  it('focuses the main area when the opener has left the page', async () => {
    const { w, open } = mountPage()
    await open()
    w.vm.opener = false
    await nextTick()
    w.vm.close()
    expect(focusedId()).toBe('main')
  })

  it('leaves focus to the caller when it was opened without an event', async () => {
    const { w, onClose } = mountPage()
    await w.vm.open()
    const main = vi.spyOn(w.get<HTMLElement>('#main').element, 'focus')
    w.vm.close()
    expect(onClose).toHaveBeenCalledOnce()
    expect(main).not.toHaveBeenCalled()
  })

  it('ignores a close event that arrives after it was opened again', async () => {
    const { w, el, open, onClose } = mountPage()
    await open()
    w.vm.close()
    await open()
    await w.get('dialog').trigger('close')
    expect(el.open).toBe(true)
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('refuses every way of closing while saving', async () => {
    const { w, el, open, nativeClose, tap, onClose } = mountPage({ tapOutside: true })
    await open()
    w.vm.saving = true
    await nextTick()
    w.vm.close()
    await w.get('dialog').trigger('cancel')
    await tap('dialog')
    expect(el.open).toBe(true)
    await nativeClose()
    expect(el.open).toBe(true)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('keeps focus where it was when a refused close reopens it', async () => {
    const { w, open, nativeClose } = mountPage()
    await open()
    w.vm.saving = true
    await nextTick()
    w.get<HTMLElement>('#x').element.focus()
    await nativeClose()
    expect(focusedId()).toBe('x')
  })

  it('focuses the busy button on reopen, not its busy form, when nothing had focus, as after a click in Safari', async () => {
    const { w, open, nativeClose } = mountPage()
    await open()
    w.vm.saving = true
    await nextTick()
    w.get<HTMLElement>('#cancel').element.blur()
    await nativeClose()
    expect(focusedId()).toBe('save')
  })

  it('focuses the busy button on reopen when the focused control has gone', async () => {
    const { w, open, nativeClose } = mountPage()
    await open()
    w.vm.saving = true
    await nextTick()
    const x = w.get<HTMLElement>('#x').element
    x.focus()
    x.remove()
    await nativeClose()
    expect(focusedId()).toBe('save')
  })

  it('focuses the busy button on reopen when saving disabled the focused control', async () => {
    const { w, open, nativeClose } = mountPage()
    await open()
    w.get<HTMLElement>('#delete').element.focus()
    w.vm.saving = true
    await nextTick()
    await nativeClose()
    expect(focusedId()).toBe('save')
  })

  it('stays open by every way of closing while `ask` says so, and asks each time', async () => {
    let unsaved = true
    const ask = vi.fn(() => unsaved)
    const { w, el, open, nativeClose, tap, onClose } = mountPage({ tapOutside: true, ask })
    await open()
    w.vm.close()
    await w.get('dialog').trigger('cancel')
    await tap('dialog')
    await nativeClose()
    expect(el.open).toBe(true)
    expect(ask).toHaveBeenCalledTimes(4)
    expect(onClose).not.toHaveBeenCalled()

    w.vm.saving = true
    await nativeClose()
    expect(ask).toHaveBeenCalledTimes(4) // nothing to ask while saving
    w.vm.saving = false

    unsaved = false
    await nativeClose()
    expect(el.open).toBe(false)
    expect(onClose).toHaveBeenCalledOnce()
    expect(focusedId()).toBe('opener')
  })

  it('closes on a tap outside only when asked to, and only if the press began there', async () => {
    const off = mountPage()
    await off.open()
    await off.tap('dialog')
    expect(off.el.open).toBe(true)
    off.w.unmount()

    const { el, open, tap } = mountPage({ tapOutside: true })
    await open()
    await tap('#cancel')
    expect(el.open).toBe(true)
    await tap('dialog')
    expect(el.open).toBe(false)
  })

  it('closes natively without reporting a close when its page goes away', async () => {
    const { w, el, open, onClose } = mountPage()
    await open()
    w.unmount()
    expect(el.open).toBe(false)
    expect(onClose).not.toHaveBeenCalled()
  })
})

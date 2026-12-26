<script setup lang="ts">
import { ref } from 'vue'
import { useDialog } from '../../composables/useDialog'

const props = withDefaults(
  defineProps<{
    id: string
    title: string
    /** The confirm button's label; none once confirming can't work any more. */
    action: string | null
    cancel?: string
    danger?: boolean
    busy?: boolean
  }>(),
  { cancel: 'Go back' },
)
const emit = defineEmits<{ confirm: []; close: [] }>()

const dialog = ref<HTMLDialogElement | null>(null)
const cancelButton = ref<HTMLButtonElement | null>(null)
const focusCancel = () => cancelButton.value?.focus()
const { open, close, on } = useDialog(dialog, {
  first: () => cancelButton.value,
  saving: () => props.busy,
  onClose: () => emit('close'),
})
defineExpose({ open, close, focusCancel })
</script>

<template>
  <dialog
    ref="dialog"
    class="mt-sheet tm-sheet"
    role="alertdialog"
    :aria-labelledby="`${id}-title`"
    :aria-describedby="`${id}-text`"
    v-on="on"
  >
    <div class="mt-sheet__header">
      <h2 :id="`${id}-title`" class="mt-sheet__title">{{ title }}</h2>
    </div>
    <div class="tm-form">
      <slot name="problem" />
      <div :id="`${id}-text`" class="tm-confirm-body"><slot /></div>
      <button
        v-if="action"
        class="mt-button mt-button--block"
        :class="danger ? 'mt-button--danger' : 'mt-button--primary'"
        type="button"
        :aria-disabled="busy || undefined"
        :aria-busy="busy || undefined"
        @click="busy || emit('confirm')"
      >
        <span v-if="busy" class="mt-spinner" aria-hidden="true"></span>{{ action }}
      </button>
      <button
        ref="cancelButton"
        class="mt-button mt-button--secondary mt-button--block"
        type="button"
        :aria-disabled="busy || undefined"
        @click="close"
      >
        {{ cancel }}
      </button>
    </div>
  </dialog>
</template>

<style scoped src="../../pages/team-page.css"></style>
<style scoped src="./season-sheet.css"></style>

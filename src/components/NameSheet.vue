<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { updateName, useSession } from '../composables/useSession'
import { ApiError } from '../lib/api'
import { memberNameError } from '../lib/memberName'
import { fieldErrorText } from '../lib/errorText'
import NameField from './NameField.vue'

/** "Your name" (mockup 228): the viewer renames their own membership. */
const emit = defineEmits<{ close: []; saved: [name: string] }>()
const { bootstrap } = useSession()
const name = ref(bootstrap.value?.viewer.displayName ?? '')
const error = ref<string | null>(null)
const saving = ref(false)
const failed = ref(false)
const dialog = ref<HTMLDialogElement | null>(null)
const field = ref<InstanceType<typeof NameField> | null>(null)
const saveButton = ref<HTMLButtonElement | null>(null)

onMounted(async () => {
  dialog.value?.showModal()
  await nextTick()
  field.value?.focus()
  field.value?.select() // typing replaces the old name
})
let unmounting = false
onBeforeUnmount(() => {
  unmounting = true
  dialog.value?.close()
})
function requestClose() {
  if (!saving.value) emit('close')
}
/** A second Esc can close a native dialog even when cancel is prevented: reopen while saving. */
function onNativeClose() {
  if (unmounting) return
  if (saving.value) dialog.value?.showModal()
  else emit('close')
}
let pressedBackdrop = false
function onBackdropClick(event: MouseEvent) {
  if (pressedBackdrop && event.target === dialog.value) requestClose()
  pressedBackdrop = false
}

async function showError(message: string) {
  error.value = message
  await nextTick()
  field.value?.focus()
}
async function save() {
  if (saving.value) return
  failed.value = false
  const problem = memberNameError(name.value)
  if (problem) return showError(problem)
  error.value = null
  const trimmed = name.value.trim()
  if (trimmed === bootstrap.value?.viewer.displayName) return emit('close')
  saveButton.value?.focus() // the field goes inert while saving
  saving.value = true
  try {
    const viewer = await updateName(trimmed)
    saving.value = false
    emit('saved', viewer.displayName) // the server's spelling of it
  } catch (e) {
    saving.value = false
    if (!(e instanceof ApiError)) throw e
    // A lost session or removed access already went to the app-wide handler.
    if (e.code === 'unauthenticated' || e.code === 'access_removed') return
    const serverProblem = e.fieldErrors?.displayName?.[0]
    if (serverProblem) {
      return showError(memberNameError(name.value) ?? fieldErrorText(serverProblem))
    }
    failed.value = true
  }
}
</script>

<template>
  <dialog
    ref="dialog"
    class="mt-sheet ns-sheet"
    aria-labelledby="name-sheet-title"
    @cancel.prevent="requestClose"
    @close="onNativeClose"
    @pointerdown="pressedBackdrop = $event.target === dialog"
    @click="onBackdropClick"
  >
    <div class="mt-sheet__header">
      <h2 id="name-sheet-title" class="mt-sheet__title">Your name</h2>
    </div>
    <form class="ns-form" novalidate :aria-busy="saving || undefined" @submit.prevent="save">
      <div v-if="failed" class="mt-alert mt-alert--danger" role="alert">
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7.5v5.5M12 16.5v.01" />
        </svg>
        <div class="mt-alert__body">
          <span class="mt-alert__title">Couldn't save your name</span
          ><span>Your change is still here. Check your connection and try again.</span>
        </div>
      </div>
      <div class="ns-fields" :inert="saving || undefined">
        <NameField
          id="member-name"
          ref="field"
          v-model="name"
          :error="error"
          help="Teammates see this on matches and results. Up to 40 characters."
        />
      </div>
      <button
        ref="saveButton"
        class="mt-button mt-button--primary mt-button--block"
        type="submit"
        :aria-disabled="saving || undefined"
        :aria-busy="saving || undefined"
      >
        <span v-if="saving" class="mt-spinner" aria-hidden="true"></span>
        {{ saving ? 'Saving…' : failed ? 'Try again' : 'Save' }}
      </button>
      <button
        class="mt-button mt-button--secondary mt-button--block"
        type="button"
        :aria-disabled="saving || undefined"
        @click="requestClose"
      >
        Cancel
      </button>
    </form>
  </dialog>
</template>

<style scoped>
.ns-form {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-4);
  padding: var(--mt-space-4);
}
.ns-sheet h2 {
  margin: 0;
}
.ns-fields[inert] {
  opacity: 0.6;
}
</style>

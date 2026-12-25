<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useDialog } from '../../composables/useDialog'
import type { MemberRef } from '../../composables/useMatchDraft'
import { onOptionKey } from '../../lib/listbox'
import FieldError from '../FieldError.vue'

/**
 * The optional "Opponent was a teammate" choice (mockup #417): closed by default, so a routine
 * log keeps its steps. Picking opens a sheet of the team's active members.
 */
const props = defineProps<{
  value: MemberRef | null
  /** Active teammates, the viewer left out, A–Z. */
  teammates: readonly MemberRef[]
  /** The roster hasn't loaded yet, or failed to. */
  status: 'loading' | 'ready' | 'failed'
  /** The teammate already saved on the match being edited, offered even after they left. */
  stored?: MemberRef | null | undefined
  isFormer: (membershipId: string) => boolean
  error?: string | undefined
}>()
const emit = defineEmits<{ select: [teammate: MemberRef]; clear: []; open: [] }>()

const dialog = ref<HTMLDialogElement | null>(null)
const addButton = ref<HTMLButtonElement | null>(null)
const clearButton = ref<HTMLButtonElement | null>(null)

/** A stored former member stays listed, first, until the edit is saved; nobody else who left is. */
const options = computed(() =>
  props.stored && props.isFormer(props.stored.membershipId)
    ? [props.stored, ...props.teammates]
    : props.teammates,
)
const selected = (m: MemberRef) => m.membershipId === props.value?.membershipId

/** The current choice, else the first option, else (nothing listed yet) Close. */
const first = () =>
  dialog.value?.querySelector<HTMLElement>('[aria-selected="true"]') ??
  dialog.value?.querySelector<HTMLElement>('[role="option"]') ??
  dialog.value?.querySelector<HTMLElement>('button')
const { open, close, on } = useDialog(dialog, { first, tapOutside: true })
function openSheet(event: MouseEvent) {
  emit('open')
  void open(event)
}
// On the first open the roster is still loading: once options appear, focus moves onto them,
// unless the user has already moved it away from the Close fallback.
watch(
  () => options.value.length > 0,
  (listed) => {
    const el = document.activeElement
    const untouched = el === dialog.value || el === dialog.value?.querySelector('button')
    if (listed && dialog.value?.open && untouched) first()?.focus()
  },
  { flush: 'post' },
)
async function choose(teammate: MemberRef) {
  emit('select', teammate)
  close()
  await nextTick()
  clearButton.value?.focus()
}
async function clear() {
  emit('clear')
  await nextTick()
  addButton.value?.focus()
}

defineExpose({ focus: () => (clearButton.value ?? addButton.value)?.focus() })
</script>

<template>
  <button
    v-if="!value"
    ref="addButton"
    class="mt-disclosure"
    type="button"
    aria-haspopup="dialog"
    @click="openSheet"
  >
    <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 5v14M5 12h14" /></svg
    >Opponent was a teammate <span class="mt-help">(optional)</span>
  </button>
  <div v-else class="mt-field" role="group" aria-labelledby="teammate-label">
    <span id="teammate-label" class="mt-label"
      >Teammate opponent <span class="mt-help">(optional)</span></span
    >
    <div class="mt-selection" :class="{ 'mt-input--invalid': error }">
      <span class="mt-selection__text"
        >{{ value.displayName }}
        <span v-if="isFormer(value.membershipId)" class="mt-badge">Former member</span></span
      >
      <button
        ref="clearButton"
        class="mt-icon-button"
        type="button"
        aria-label="Clear teammate opponent"
        :aria-describedby="error ? 'teammate-error' : undefined"
        @click="clear"
      >
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
    </div>
    <FieldError v-if="error" id="teammate-error">{{ error }}</FieldError>
    <button
      class="mt-button mt-button--tertiary mt-unknown-link"
      type="button"
      aria-haspopup="dialog"
      @click="openSheet"
    >
      Change teammate
    </button>
    <p class="mt-help">
      Team results leave out matches against a teammate unless someone includes them. Your own
      results still count it.
    </p>
  </div>

  <dialog
    ref="dialog"
    class="mt-sheet mt-sheet--logger"
    aria-labelledby="teammate-sheet-title"
    v-on="on"
  >
    <div class="mt-sheet__header">
      <h3 id="teammate-sheet-title" class="mt-sheet__title">Which teammate did you play?</h3>
      <button type="button" class="mt-icon-button" aria-label="Close" @click="close">
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
    </div>
    <ul v-if="options.length" class="mt-listbox" role="listbox" aria-label="Teammates">
      <li
        v-for="m in options"
        :key="m.membershipId"
        class="mt-option"
        :class="{ 'mt-option--active': selected(m) }"
        role="option"
        tabindex="-1"
        :aria-selected="selected(m)"
        @click="choose(m)"
        @keydown="onOptionKey($event, () => choose(m))"
      >
        <span class="mt-option__text"
          >{{ m.displayName
          }}<span v-if="isFormer(m.membershipId)" class="mt-option__sub"
            >Former member{{ selected(m) ? ' · current choice' : '' }}</span
          ></span
        >
        <svg
          v-if="selected(m)"
          class="mt-icon mt-option__check"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path d="M4 12.5 9.5 18 20 6.5" />
        </svg>
      </li>
    </ul>
    <p v-else class="mt-listbox__empty" role="status">
      {{
        status === 'loading'
          ? 'Loading teammates…'
          : status === 'failed'
            ? "Couldn't load your teammates. Close this and try again."
            : 'No teammates yet. They appear here once they join the team.'
      }}
    </p>
  </dialog>
</template>

<style scoped>
.mt-field {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-2);
}
.mt-unknown-link {
  align-self: flex-start;
}
.mt-disclosure {
  align-self: flex-start;
}
</style>

<script setup lang="ts">
import { NOTE_MAX } from '../../../shared/contracts/matches'
import type { useMatchDraft } from '../../composables/useMatchDraft'
import FieldError from '../FieldError.vue'

/** The collapsible optional note (mockups 31 and 71). */
defineProps<{ draft: ReturnType<typeof useMatchDraft>; error?: string | undefined }>()
const open = defineModel<boolean>('open', { required: true })
</script>

<template>
  <div>
    <button
      class="mt-disclosure"
      type="button"
      :aria-expanded="open"
      aria-controls="note-panel"
      @click="open = !open"
    >
      <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
        <path :d="open ? 'm6 15 6-6 6 6' : 'M12 5v14M5 12h14'" /></svg
      >{{ open ? 'Note' : 'Add note' }} <span class="mt-help">(optional)</span>
    </button>
    <div id="note-panel" :hidden="!open">
      <textarea
        class="mt-textarea"
        aria-label="Note"
        :aria-invalid="error ? 'true' : undefined"
        :aria-describedby="error ? 'note-error note-help' : 'note-help'"
        :maxlength="NOTE_MAX"
        :value="draft.note.value"
        @input="draft.setNote(($event.target as HTMLTextAreaElement).value)"
      ></textarea>
      <FieldError v-if="error" id="note-error">{{ error }}</FieldError>
      <p id="note-help" class="mt-help">
        Teammates can read notes. Only you can edit them. Don't include opponents' names or personal
        details.
      </p>
    </div>
  </div>
</template>

<style scoped>
.mt-disclosure {
  display: inline-flex;
  align-items: center;
  gap: var(--mt-space-2);
  min-height: var(--mt-touch-min);
  padding: 0 var(--mt-space-1);
  border: 0;
  background: transparent;
  color: var(--mt-color-accent-text);
  font-weight: var(--mt-weight-semibold);
  cursor: pointer;
}
.mt-disclosure .mt-help {
  font-weight: var(--mt-weight-regular);
}
</style>

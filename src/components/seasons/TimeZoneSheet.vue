<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import { useDialog } from '../../composables/useDialog'
import type { Seasons } from '../../composables/useSeasons'
import { mayHaveSaved } from '../../lib/api'
import { errorText, fieldErrorText } from '../../lib/errorText'
import { formatTimeZone, timeZoneNames } from '../../lib/seasonDates'
import AlertBox from '../AlertBox.vue'
import FieldError from '../FieldError.vue'
import ConfirmDialog from './ConfirmDialog.vue'

/** `current` is the team's timezone. */
const props = defineProps<{ seasons: Seasons; current: string }>()
const emit = defineEmits<{ close: []; changed: [timeZone: string] }>()

const choice = ref(props.current)
const zones = timeZoneNames(props.current)
const saving = ref(false)
const failure = ref('')
const refusal = ref('')

const dialog = ref<HTMLDialogElement | null>(null)
const select = ref<HTMLSelectElement | null>(null)
const saveButton = ref<HTMLButtonElement | null>(null)
const confirmation = ref<InstanceType<typeof ConfirmDialog> | null>(null)
const { open, close, on } = useDialog(dialog, {
  first: () => select.value,
  saving: () => saving.value,
  onClose: () => emit('close'),
  tapOutside: true,
})
onMounted(() => open())

let unanswered = false
async function submit() {
  if (saving.value) return
  if (unanswered && choice.value === props.current) {
    failure.value = refusal.value = ''
    saveButton.value?.focus()
    saving.value = true
    const check = await props.seasons.load()
    saving.value = false
    if (!check.ok) return void (failure.value = check.error ? errorText(check.error) : '')
  }
  if (choice.value === props.current) return close()
  void confirmation.value?.open()
}
async function save() {
  confirmation.value?.close()
  failure.value = refusal.value = ''
  saving.value = true
  const result = await props.seasons.setTimeZone(choice.value)
  saving.value = false
  if (result.ok) return emit('changed', choice.value)
  unanswered ||= mayHaveSaved(result.error)
  const problem = result.error.fieldErrors?.timeZone?.[0]
  if (!problem) return void (failure.value = errorText(result.error))
  refusal.value = fieldErrorText(problem)
  await nextTick()
  select.value?.focus()
}
</script>

<template>
  <dialog ref="dialog" class="mt-sheet tm-sheet" aria-labelledby="season-timezone-title" v-on="on">
    <div class="mt-sheet__header">
      <h2 id="season-timezone-title" class="mt-sheet__title">Change timezone</h2>
      <button class="mt-icon-button" type="button" aria-label="Close" @click="close">
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
    </div>
    <form class="tm-form" novalidate :aria-busy="saving || undefined" @submit.prevent="submit">
      <AlertBox v-if="failure" tone="danger" title="Couldn't change the timezone">{{
        failure
      }}</AlertBox>
      <div class="ss-fields" :inert="saving || undefined">
        <div class="mt-field">
          <label class="mt-label" for="team-zone">Team timezone</label>
          <select
            id="team-zone"
            ref="select"
            v-model="choice"
            class="mt-input ss-input"
            :class="{ 'mt-input--invalid': refusal }"
            :aria-invalid="refusal ? 'true' : undefined"
            :aria-describedby="refusal ? 'team-zone-error team-zone-help' : 'team-zone-help'"
          >
            <option v-for="z in zones" :key="z" :value="z">{{ formatTimeZone(z) }}</option>
          </select>
          <FieldError v-if="refusal" id="team-zone-error">{{ refusal }}</FieldError>
          <p id="team-zone-help" class="mt-help">
            Seasons start and end at midnight in this timezone, for everyone on the team.
          </p>
        </div>
      </div>
      <button
        ref="saveButton"
        class="mt-button mt-button--primary mt-button--block"
        :class="{ 'mt-button--pending': saving }"
        type="submit"
        :aria-disabled="saving || undefined"
        :aria-busy="saving || undefined"
      >
        <span v-if="saving" class="mt-spinner" aria-hidden="true"></span
        >{{ saving ? 'Saving…' : failure ? 'Try again' : 'Save timezone' }}
      </button>
    </form>

    <ConfirmDialog
      id="season-zone-confirm"
      ref="confirmation"
      title="Change the team's timezone?"
      action="Change timezone"
      @confirm="save"
      @close="saveButton?.focus()"
    >
      <p>
        Every season will start and end at midnight in {{ formatTimeZone(choice) }} instead of
        {{ formatTimeZone(current) }}. Matches logged close to midnight on a season's first or last
        day can move to another season.
      </p>
      <p>Results regroup right away for everyone. No matches are deleted.</p>
    </ConfirmDialog>
  </dialog>
</template>

<style scoped src="../../pages/team-page.css"></style>
<style scoped src="./season-sheet.css"></style>

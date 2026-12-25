<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import { FORMATS, formatSchema } from '../../../shared/contracts/common'
import type { CreateSeasonRequest, Season } from '../../../shared/contracts/seasons'
import { useDialog } from '../../composables/useDialog'
import { useSeasonForm } from '../../composables/useSeasonForm'
import type { Seasons } from '../../composables/useSeasons'
import { errorText } from '../../lib/errorText'
import { onRadioGroupKey } from '../../lib/radio'
import { formatTimeZone, timeZoneNames } from '../../lib/seasonDates'
import AlertBox from '../AlertBox.vue'
import FieldError from '../FieldError.vue'

/** "New season" (mockup 641). */
const props = defineProps<{ seasons: Seasons }>()
const emit = defineEmits<{ close: []; added: [season: Season] }>()

const { timeZone } = props.seasons
const form = useSeasonForm(props.seasons)
const { draft, errors, summary, dirty, ownTimeZone } = form
const FORMAT_VALUES = formatSchema.options
const zones = timeZoneNames(ownTimeZone)

const dialog = ref<HTMLDialogElement | null>(null)
const closeButton = ref<HTMLButtonElement | null>(null)
const formatGroup = ref<HTMLElement | null>(null)
const lastDay = ref<HTMLInputElement | null>(null)
const saveButton = ref<HTMLButtonElement | null>(null)
const saving = ref(false)
const failure = ref<string | null>(null)

const tabStop = (root: HTMLElement | null | undefined) =>
  root?.querySelector<HTMLElement>('[tabindex="0"]')
async function focusFirstInvalid() {
  await nextTick()
  const invalid = dialog.value?.querySelector<HTMLElement>('[aria-invalid="true"]')
  ;(tabStop(invalid) ?? invalid)?.focus()
}

async function save() {
  if (saving.value) return
  failure.value = null
  const request = form.validate(lastDay.value?.validity.badInput ?? false)
  if (!request) return focusFirstInvalid()
  // Another admin may have set the timezone since the page loaded; sending ours would replace it.
  if (!timeZone.value) await whileSaving(props.seasons.load())
  if (form.overlaps()) return focusFirstInvalid()
  const effect = form.pastEffect(request)
  if (!effect) return send(request)
  past.value = { request, effect }
  return askPast()
}
/** The fields go inert meanwhile, so focus inside them moves to the button first. */
function whileSaving<T>(work: Promise<T>): Promise<T> {
  saveButton.value?.focus()
  saving.value = true
  return work.finally(() => (saving.value = false))
}
async function send(request: CreateSeasonRequest) {
  const result = await whileSaving(props.seasons.add(request, draft.timeZone))
  if (result.ok) return emit('added', result.season)
  if (form.applyRefusal(result.error)) return focusFirstInvalid()
  failure.value = `Your entry is still here. ${errorText(result.error)}`
}

// ---- A first day in the past moves matches already logged, so it asks first.
const past = ref<{ request: CreateSeasonRequest; effect: string } | null>(null)
const pastDialog = ref<HTMLDialogElement | null>(null)
const goBackButton = ref<HTMLButtonElement | null>(null)
const {
  open: askPast,
  close: closePast,
  on: pastEvents,
} = useDialog(pastDialog, {
  first: () => goBackButton.value,
  onClose: () => saveButton.value?.focus(),
})
function confirmPast() {
  closePast()
  return send(past.value!.request)
}

// ---- Closing: unsaved changes ask first, as in the deck form (mockup 121).
const discardDialog = ref<HTMLDialogElement | null>(null)
const keepEditingButton = ref<HTMLButtonElement | null>(null)
const {
  open: askDiscard,
  close: keepEditing,
  on: discardEvents,
} = useDialog(discardDialog, {
  first: () => keepEditingButton.value,
  onClose: () => closeButton.value?.focus(),
})
const {
  open,
  close: requestClose,
  on: sheetEvents,
} = useDialog(dialog, {
  first: () => tabStop(formatGroup.value),
  saving: () => saving.value,
  ask() {
    if (dirty.value) void askDiscard()
    return dirty.value
  },
  onClose: () => emit('close'),
  tapOutside: true,
})
onMounted(() => open())
function discard() {
  keepEditing()
  emit('close')
}

defineExpose({ dirty, requestClose })
</script>

<template>
  <dialog
    ref="dialog"
    class="mt-sheet tm-sheet"
    aria-labelledby="season-sheet-title"
    v-on="sheetEvents"
  >
    <div class="mt-sheet__header">
      <h2 id="season-sheet-title" class="mt-sheet__title">New season</h2>
      <button
        ref="closeButton"
        class="mt-icon-button"
        type="button"
        aria-label="Close"
        @click="requestClose"
      >
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
    </div>
    <form class="tm-form" novalidate :aria-busy="saving || undefined" @submit.prevent="save">
      <AlertBox v-if="summary" tone="danger" :title="summary.title">{{ summary.text }}</AlertBox>
      <AlertBox v-else-if="failure" tone="danger" title="Couldn't save the season">{{
        failure
      }}</AlertBox>

      <div class="ss-fields" :inert="saving || undefined">
        <div class="mt-field">
          <span id="season-format-label" class="mt-label">Format</span>
          <div
            ref="formatGroup"
            class="mt-segmented ss-formats"
            role="radiogroup"
            aria-labelledby="season-format-label"
            :aria-invalid="errors.format ? 'true' : undefined"
            :aria-describedby="errors.format ? 'season-format-error' : undefined"
            @keydown="
              onRadioGroupKey(
                $event,
                FORMAT_VALUES,
                draft.format ?? FORMAT_VALUES[0]!,
                (f) => (draft.format = formatSchema.parse(f)),
              )
            "
          >
            <button
              v-for="(f, i) in FORMAT_VALUES"
              :key="f"
              class="mt-segmented__option"
              type="button"
              role="radio"
              :data-value="f"
              :aria-checked="draft.format === f"
              :tabindex="(draft.format ? draft.format === f : i === 0) ? 0 : -1"
              @click="draft.format = f"
            >
              {{ FORMATS[f] }}
            </button>
          </div>
          <FieldError v-if="errors.format" id="season-format-error">{{ errors.format }}</FieldError>
        </div>

        <div class="mt-field">
          <label class="mt-label" for="season-name">Name</label>
          <input
            id="season-name"
            v-model="draft.name"
            class="mt-input ss-input"
            :class="{ 'mt-input--invalid': errors.name }"
            type="text"
            autocomplete="off"
            :aria-invalid="errors.name ? 'true' : undefined"
            :aria-describedby="
              errors.name ? 'season-name-error season-name-help' : 'season-name-help'
            "
          />
          <FieldError v-if="errors.name" id="season-name-error">{{ errors.name }}</FieldError>
          <p id="season-name-help" class="mt-help">Up to 40 characters, such as “Spring RCQ”.</p>
        </div>

        <div class="mt-field">
          <label class="mt-label" for="season-first">First day</label>
          <input
            id="season-first"
            v-model="draft.startsOn"
            class="mt-input ss-input"
            :class="{ 'mt-input--invalid': errors.startsOn }"
            type="date"
            max="9999-12-31"
            :aria-invalid="errors.startsOn ? 'true' : undefined"
            :aria-describedby="
              errors.startsOn ? 'season-first-error season-first-help' : 'season-first-help'
            "
          />
          <FieldError v-if="errors.startsOn" id="season-first-error">{{
            errors.startsOn
          }}</FieldError>
          <p id="season-first-help" class="mt-help">
            {{
              timeZone
                ? `Starts at midnight, ${formatTimeZone(timeZone)} time.`
                : 'Starts at midnight in the timezone below.'
            }}
          </p>
        </div>

        <div class="mt-field">
          <label class="mt-label" for="season-last">Last day (optional)</label>
          <input
            id="season-last"
            ref="lastDay"
            v-model="draft.endsOn"
            class="mt-input ss-input"
            :class="{ 'mt-input--invalid': errors.endsOn }"
            type="date"
            max="9999-12-31"
            :aria-invalid="errors.endsOn ? 'true' : undefined"
            :aria-describedby="
              errors.endsOn ? 'season-last-error season-last-help' : 'season-last-help'
            "
          />
          <FieldError v-if="errors.endsOn" id="season-last-error">{{ errors.endsOn }}</FieldError>
          <p id="season-last-help" class="mt-help">
            Counts through the end of this day. Leave it empty to run until the next season starts.
          </p>
        </div>

        <div v-if="!timeZone" class="mt-field">
          <label class="mt-label" for="season-zone">Team timezone</label>
          <select
            id="season-zone"
            v-model="draft.timeZone"
            class="mt-input ss-input"
            :class="{ 'mt-input--invalid': errors.timeZone }"
            :aria-invalid="errors.timeZone ? 'true' : undefined"
            :aria-describedby="
              errors.timeZone ? 'season-zone-error season-zone-help' : 'season-zone-help'
            "
          >
            <option v-if="!ownTimeZone" value="" disabled>Choose a timezone</option>
            <option v-for="z in zones" :key="z" :value="z">{{ formatTimeZone(z) }}</option>
          </select>
          <FieldError v-if="errors.timeZone" id="season-zone-error">{{
            errors.timeZone
          }}</FieldError>
          <p id="season-zone-help" class="mt-help">
            {{ ownTimeZone ? 'Filled in from your browser. ' : '' }}It applies to every season on
            the team, and an admin can change it later.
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
        >{{ saving ? 'Saving…' : failure ? 'Try again' : 'Add season' }}
      </button>
    </form>

    <dialog
      ref="pastDialog"
      class="mt-sheet tm-sheet"
      role="alertdialog"
      aria-labelledby="season-past-title"
      aria-describedby="season-past-text"
      v-on="pastEvents"
    >
      <div class="mt-sheet__header">
        <h2 id="season-past-title" class="mt-sheet__title">Add a season that already started?</h2>
      </div>
      <div class="tm-form">
        <div id="season-past-text" class="tm-confirm-body">
          <p>{{ past?.effect }}</p>
          <p>Results regroup right away for everyone. No matches are deleted.</p>
        </div>
        <button
          class="mt-button mt-button--primary mt-button--block"
          type="button"
          @click="confirmPast"
        >
          Add season
        </button>
        <button
          ref="goBackButton"
          class="mt-button mt-button--secondary mt-button--block"
          type="button"
          @click="closePast"
        >
          Go back
        </button>
      </div>
    </dialog>

    <dialog
      ref="discardDialog"
      class="mt-sheet tm-sheet"
      role="alertdialog"
      aria-labelledby="season-discard-title"
      aria-describedby="season-discard-text"
      v-on="discardEvents"
    >
      <div class="mt-sheet__header">
        <h2 id="season-discard-title" class="mt-sheet__title">Discard your changes?</h2>
      </div>
      <div class="tm-form">
        <p id="season-discard-text">Your new season hasn't been saved.</p>
        <button
          ref="keepEditingButton"
          class="mt-button mt-button--secondary mt-button--block"
          type="button"
          @click="keepEditing"
        >
          Keep editing
        </button>
        <button class="mt-button mt-button--danger mt-button--block" type="button" @click="discard">
          Discard changes
        </button>
      </div>
    </dialog>
  </dialog>
</template>

<style scoped src="../../pages/team-page.css"></style>
<style scoped>
.tm-sheet :is(h2, p) {
  margin: 0;
  overflow-wrap: anywhere;
}
.ss-fields {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-4);
}
.ss-fields[inert] {
  opacity: 0.6;
}
.ss-formats {
  grid-template-columns: repeat(3, 1fr);
}
.ss-input {
  padding-left: var(--mt-space-3);
  font: inherit;
  color: inherit;
}
</style>

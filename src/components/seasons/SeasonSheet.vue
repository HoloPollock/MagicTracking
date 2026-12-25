<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { FORMATS, formatSchema } from '../../../shared/contracts/common'
import type { CreateSeasonRequest, Season } from '../../../shared/contracts/seasons'
import { useDialog } from '../../composables/useDialog'
import { useSeasonForm } from '../../composables/useSeasonForm'
import { SEASON_GONE, type Seasons } from '../../composables/useSeasons'
import { mayHaveSaved, type ApiError } from '../../lib/api'
import { errorText } from '../../lib/errorText'
import { onRadioGroupKey } from '../../lib/radio'
import { formatTimeZone, timeZoneNames } from '../../lib/seasonDates'
import AlertBox from '../AlertBox.vue'
import FieldError from '../FieldError.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import StaleSeason from './StaleSeason.vue'

const props = defineProps<{
  seasons: Seasons
  /** The season being edited; null adds one. */
  season: Season | null
}>()
const emit = defineEmits<{ close: []; saved: [season: Season]; reload: [latest: Season] }>()

const { timeZone } = props.seasons
const form = useSeasonForm(props.seasons, props.season)
const { draft, errors, summary, ownTimeZone } = form
const FORMAT_VALUES = formatSchema.options
const zones = timeZoneNames(ownTimeZone)

const dialog = ref<HTMLDialogElement | null>(null)
const closeButton = ref<HTMLButtonElement | null>(null)
const formatGroup = ref<HTMLElement | null>(null)
const nameInput = ref<HTMLInputElement | null>(null)
const lastDay = ref<HTMLInputElement | null>(null)
const saveButton = ref<HTMLButtonElement | null>(null)
const saving = ref(false)
const failure = ref<string | null>(null)
/** Why this version can't be saved any more: someone else changed the season, or deleted it. */
const lost = ref<'changed' | 'gone' | null>(null)
const dirty = computed(() => form.dirty.value && !lost.value)
let unanswered = false
function showFailure(error: ApiError) {
  failure.value = `Your entry is still here. ${errorText(error)}`
}
async function showGone() {
  lost.value = 'gone'
  failure.value = SEASON_GONE
  await nextTick()
  closeButton.value?.focus()
}
function onReloaded(latest: Season | undefined) {
  return latest ? emit('reload', latest) : showGone()
}

const tabStop = (root: HTMLElement | null | undefined) =>
  root?.querySelector<HTMLElement>('[tabindex="0"]')
async function focusFirstInvalid() {
  await nextTick()
  const invalid = dialog.value?.querySelector<HTMLElement>('[aria-invalid="true"]')
  ;(tabStop(invalid) ?? invalid)?.focus()
}

async function save(confirmed?: string) {
  if (saving.value || lost.value) return
  failure.value = null
  const request = form.validate(lastDay.value?.validity.badInput ?? false)
  if (!request) return focusFirstInvalid()
  if (props.season && !form.dirty.value && !unanswered) return requestClose()
  if (!timeZone.value) {
    const check = await whileSaving(props.seasons.load())
    if (!check.ok) return check.error ? showFailure(check.error) : undefined
  }
  if (form.overlaps()) return focusFirstInvalid()
  const effect = form.effect(request)
  if (!effect || effect.text === confirmed) return send(request)
  asked.value = effect
  return confirmation.value?.open()
}
function whileSaving<T>(work: Promise<T>): Promise<T> {
  saveButton.value?.focus()
  saving.value = true
  return work.finally(() => (saving.value = false))
}
async function send(request: CreateSeasonRequest) {
  if (props.season) return sendEdit(props.season, request)
  const result = await whileSaving(props.seasons.add(request, draft.timeZone))
  if (result.ok) return emit('saved', result.season)
  return onRefused(result.error)
}
async function sendEdit(season: Season, { name, startsOn, endsOn = null }: CreateSeasonRequest) {
  const result = await whileSaving(props.seasons.edit(season, { name, startsOn, endsOn }))
  if (result.ok) return emit('saved', result.value)
  unanswered ||= mayHaveSaved(result.error)
  if (result.error.code === 'stale_edit') return void (lost.value = 'changed')
  if (result.error.code === 'not_found') return showGone()
  return onRefused(result.error)
}
function onRefused(error: ApiError) {
  if (form.applyRefusal(error)) return focusFirstInvalid()
  showFailure(error)
}

const asked = ref<{ title: string; action: string; text: string } | null>(null)
const confirmation = ref<InstanceType<typeof ConfirmDialog> | null>(null)
function confirm() {
  confirmation.value?.close()
  return save(asked.value?.text)
}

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
  first: () => (props.season ? nameInput.value : tabStop(formatGroup.value)),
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
      <h2 id="season-sheet-title" class="mt-sheet__title">
        {{ season ? 'Edit season' : 'New season' }}
      </h2>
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
    <form class="tm-form" novalidate :aria-busy="saving || undefined" @submit.prevent="save()">
      <StaleSeason
        v-if="season && lost === 'changed'"
        :id="season.id"
        :seasons="seasons"
        @reloaded="onReloaded"
        >Reload to see the latest version, then make your change again. Your changes here won't be
        saved.</StaleSeason
      >
      <AlertBox v-else-if="summary" tone="danger" :title="summary.title">{{
        summary.text
      }}</AlertBox>
      <AlertBox v-else-if="failure" tone="danger" title="Couldn't save the season">{{
        failure
      }}</AlertBox>

      <div class="ss-fields" :inert="saving || !!lost || undefined">
        <div v-if="season" class="mt-field" role="group" aria-labelledby="season-format-label">
          <span id="season-format-label" class="mt-label">Format</span>
          <p>{{ FORMATS[season.format] }}</p>
          <p class="mt-help">
            The format can't change. To move a season to another format, delete it and add a new
            one.
          </p>
        </div>
        <div v-else class="mt-field">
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
            ref="nameInput"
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
        v-if="!lost"
        ref="saveButton"
        class="mt-button mt-button--primary mt-button--block"
        :class="{ 'mt-button--pending': saving }"
        type="submit"
        :aria-disabled="saving || undefined"
        :aria-busy="saving || undefined"
      >
        <span v-if="saving" class="mt-spinner" aria-hidden="true"></span
        >{{ saving ? 'Saving…' : failure ? 'Try again' : season ? 'Save changes' : 'Add season' }}
      </button>
    </form>

    <ConfirmDialog
      id="season-confirm"
      ref="confirmation"
      :title="asked?.title ?? ''"
      :action="asked?.action ?? ''"
      @confirm="confirm"
      @close="saveButton?.focus()"
    >
      <p>{{ asked?.text }}</p>
      <p>Results regroup right away for everyone. No matches are deleted.</p>
    </ConfirmDialog>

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
        <p id="season-discard-text">
          {{
            season
              ? `Your changes to ${season.name} haven't been saved.`
              : "Your new season hasn't been saved."
          }}
        </p>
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
<style scoped src="./season-sheet.css"></style>

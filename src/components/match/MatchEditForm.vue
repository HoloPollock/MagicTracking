<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router'
import { FORMATS } from '../../../shared/contracts/common'
import type { ListedMatch } from '../../../shared/contracts/matches'
import { useFlag } from '../../composables/useFlag'
import { useMatchDraft } from '../../composables/useMatchDraft'
import { useDraftErrors, useOpponentCatalog } from '../../composables/useMatchForm'
import type { Teammates } from '../../composables/useTeam'
import GameEditor from '../logger/GameEditor.vue'
import MatchDetailsField from '../logger/MatchDetailsField.vue'
import NoteField from '../logger/NoteField.vue'
import OpponentPicker from '../logger/OpponentPicker.vue'
import TeammatePicker from '../logger/TeammatePicker.vue'

/**
 * The reporter's edit mode for one match (mockup 71): the logger's controls, prefilled from the
 * saved record. The deck, format and logged-at time stay as logged.
 */
const props = defineProps<{
  match: ListedMatch
  logged: string
  /** The details page's roster, shared so the edit makes no second `/members` request. */
  roster: Teammates
}>()
const emit = defineEmits<{
  saved: [match: ListedMatch]
  /** Leave edit mode without saving. */
  close: []
  /** The saved match changed or vanished elsewhere: reload the details, dropping these edits. */
  reload: []
}>()

const draft = useMatchDraft(props.match)
const opponents = useOpponentCatalog(() => props.match.format, draft)
const { catalog, listLoaded, problem: opponentProblem, creating } = opponents
const {
  opponentError,
  resultError,
  noteError,
  teammateError,
  detailErrors,
  detailsRefused,
  summary,
  focusFirstInvalid,
} = useDraftErrors(draft)

const root = ref<HTMLFormElement | null>(null)
const heading = ref<HTMLElement | null>(null)
const opponentPicker = ref<InstanceType<typeof OpponentPicker> | null>(null)
const saveAttempted = ref(false)
const noteOpen = ref(!!props.match.note)
const detailsOn = useFlag('matchDetails')
const detailsOpen = ref(false)
/** Another tab or device saved first: the form locks and nothing is resent. */
const conflict = computed(() => draft.failed.value?.code === 'stale_edit')

const focus = (selector: string) => root.value?.querySelector<HTMLElement>(selector)?.focus()
onMounted(() => heading.value?.focus())

async function onSubmit() {
  if (conflict.value || draft.pending.value) return
  // Nothing changed: leave without a save, which would only bump the version and "Edited".
  if (!draft.isDirty.value) return emit('close')
  saveAttempted.value = true
  const saved = await draft.saveEdit(detailsOn.value)
  if (saved) return emit('saved', saved)
  // Deleted in another tab meanwhile: the details then show Not found.
  if (draft.failed.value?.status === 404) return emit('reload')
  if (noteError.value) noteOpen.value = true
  if (detailsRefused.value) detailsOpen.value = true
  await nextTick()
  if (conflict.value) focus('[data-reload]')
  else if (summary.value || teammateError.value || detailsRefused.value)
    focusFirstInvalid(root.value, () => opponentPicker.value?.focus())
  else if (draft.failed.value) focus('button[type="submit"]') // focus fell out of the inert fields
}

/** Leaving with unsaved changes asks first; after a conflict they can't be saved anyway. */
const DISCARD = 'Discard your changes?'
const mayLeave = () => !draft.isDirty.value || conflict.value || window.confirm(DISCARD)
function cancel() {
  if (draft.pending.value) return
  if (mayLeave()) emit('close')
}
onBeforeRouteLeave(mayLeave)
onBeforeRouteUpdate(mayLeave)
const onUnload = (event: BeforeUnloadEvent) => {
  if (draft.isDirty.value && !conflict.value) event.preventDefault()
}
onMounted(() => window.addEventListener('beforeunload', onUnload))
onBeforeUnmount(() => window.removeEventListener('beforeunload', onUnload))
</script>

<template>
  <form
    ref="root"
    class="mt-logger"
    aria-labelledby="match-edit-title"
    novalidate
    @submit.prevent="onSubmit"
  >
    <h1 id="match-edit-title" ref="heading" class="mt-page-title" tabindex="-1">Edit match</h1>

    <div v-if="conflict" class="mt-alert mt-alert--warning" role="alert">
      <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7.5v5.5M12 16.5v.01" />
      </svg>
      <div class="mt-alert__body">
        <span class="mt-alert__title">This match changed somewhere else</span>
        <span
          >It was edited in another tab or on another device after you opened it. Reload to see the
          latest version, then make your change again. Your changes here won't be saved.</span
        >
        <button
          class="mt-button mt-button--primary"
          type="button"
          data-reload
          @click="emit('reload')"
        >
          Reload latest version
        </button>
      </div>
    </div>
    <div v-else-if="summary" class="mt-alert mt-alert--danger" role="alert">
      <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7.5v5.5M12 16.5v.01" />
      </svg>
      <div class="mt-alert__body">
        <span class="mt-alert__title">Can't save yet</span>
        <span>{{ summary }}</span>
      </div>
    </div>
    <div v-else-if="draft.failed.value" class="mt-alert mt-alert--danger" role="alert">
      <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7.5v5.5M12 16.5v.01" />
      </svg>
      <div class="mt-alert__body">
        <span class="mt-alert__title">Couldn't save your changes</span>
        <span
          >Your changes are still here.
          {{
            teammateError
              ? 'Check the teammate opponent, then save again.'
              : detailsRefused
                ? 'Check the details, then save again.'
                : 'Check your connection and try again.'
          }}</span
        >
      </div>
    </div>

    <div class="mt-logger__fields" :inert="draft.pending.value || conflict || undefined">
      <div class="mt-field" role="group" aria-labelledby="match-edit-deck">
        <span id="match-edit-deck" class="mt-label">Your deck</span>
        <div class="mt-selection mt-selection--unknown">
          <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="5" y="11" width="14" height="10" rx="2" />
            <path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg
          ><span class="mt-selection__text"
            >{{ match.deck.name }} <span class="mt-badge">{{ FORMATS[match.format] }}</span></span
          >
        </div>
        <p class="mt-help">
          The deck, format and own archetype stay as logged. To change them, delete this match and
          log it again.
        </p>
      </div>
      <p class="mt-help">Logged {{ logged }}. The logged time never changes.</p>
      <OpponentPicker
        ref="opponentPicker"
        :archetypes="catalog"
        :list-loaded="listLoaded"
        :format-label="FORMATS[match.format]"
        :value="draft.opponent.value"
        :error="opponentProblem ?? opponentError"
        :creating="creating"
        @select="draft.selectOpponent"
        @clear="draft.clearOpponent"
        @create="opponents.create"
      />
      <GameEditor :draft="draft" :save-attempted="saveAttempted" :error="resultError" />
      <TeammatePicker
        :value="draft.teammate.value"
        :teammates="roster.teammates.value"
        :status="roster.status.value"
        :stored="match.opponentMember"
        :is-former="roster.isFormer"
        :error="teammateError"
        @open="roster.load"
        @select="draft.selectTeammate"
        @clear="draft.clearTeammate"
      />
      <MatchDetailsField
        v-if="detailsOn"
        v-model:open="detailsOpen"
        :draft="draft"
        :errors="detailErrors"
      />
      <NoteField v-model:open="noteOpen" :draft="draft" :error="noteError" />
    </div>

    <button
      v-if="!conflict"
      class="mt-button mt-button--primary mt-button--block mt-button--save"
      :class="{ 'mt-button--pending': draft.pending.value }"
      :type="draft.pending.value ? 'button' : 'submit'"
      :aria-disabled="draft.pending.value || undefined"
      :aria-busy="draft.pending.value || undefined"
    >
      <span v-if="draft.pending.value" class="mt-spinner" aria-hidden="true"></span>
      {{ draft.pending.value ? 'Saving…' : draft.failed.value ? 'Try again' : 'Save changes' }}
    </button>
    <button
      class="mt-button mt-button--secondary mt-button--block"
      type="button"
      :aria-disabled="draft.pending.value || undefined"
      @click="cancel"
    >
      Cancel
    </button>
  </form>
</template>

<style scoped>
.mt-logger :is(h1, p) {
  margin: 0;
}
</style>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  shallowRef,
  watch,
} from 'vue'
import type { Archetype } from '../../../shared/contracts/archetypes'
import { FORMATS, type Format } from '../../../shared/contracts/common'
import type { TeamDeck } from '../../../shared/contracts/decks'
import {
  playersResponseSchema,
  type PlayersResponse,
  type ReportFilters,
} from '../../../shared/contracts/reports'
import { loadFilterArchetypes, useReport } from '../../composables/useResults'
import type { DraftOpponent } from '../../composables/useMatchDraft'
import { onRadioGroupKey } from '../../lib/radio'
import OpponentPicker from '../logger/OpponentPicker.vue'

const props = defineProps<{
  filters: ReportFilters
  viewer: string
  /** The team's decks, archived ones included (the page's deck list). */
  decks: readonly TeamDeck[]
}>()
const emit = defineEmits<{ close: []; apply: [filters: ReportFilters] }>()

/** Edits stay in this draft until Show results; closing the sheet discards them. */
const draft = reactive<ReportFilters>({ ...props.filters })
const team = props.filters.view === 'team'
// The URL changed underneath (browser Back): close rather than apply a stale draft over it.
watch(
  () => props.filters,
  () => emit('close'),
)

const dialog = ref<HTMLDialogElement | null>(null)
onMounted(async () => {
  dialog.value?.showModal()
  await nextTick()
  dialog.value?.querySelector<HTMLElement>('[role="radio"][tabindex="0"]')?.focus()
})
onBeforeUnmount(() => dialog.value?.close())
// Esc closes the native dialog; the page then unmounts this sheet.
const onNativeClose = () => emit('close')
let pressedBackdrop = false
function onBackdropClick(event: MouseEvent) {
  if (pressedBackdrop && event.target === dialog.value) emit('close')
  pressedBackdrop = false
}

// ---- Format: changing it drops a deck or archetype from another format (they can't match).
const formatOptions = [
  { value: 'all', label: 'All' },
  ...(Object.entries(FORMATS) as [Format, string][]).map(([value, label]) => ({ value, label })),
]
const formatValue = computed(() => draft.format ?? 'all')
const catalog = shallowRef<Archetype[]>([])
// Every archetype's format seen so far, including catalogs that arrive after the format changed.
const formatOf = new Map<string, Format>()
// An archetype is from another format if a catalog says so, or if it was chosen under another one.
const fromOtherFormat = (id: string | undefined, format: Format, chosenUnder = format) =>
  !!id && id !== 'unknown' && (chosenUnder !== format || (formatOf.get(id) ?? format) !== format)
function dropOtherFormat(format: Format | undefined, chosenUnder = format) {
  if (!format) return
  const deck = props.decks.find((d) => d.id === draft.deck)
  if (deck && deck.format !== format) draft.deck = undefined
  if (fromOtherFormat(draft.ownArchetype, format, chosenUnder)) draft.ownArchetype = undefined
  if (fromOtherFormat(draft.opponentArchetype, format, chosenUnder))
    draft.opponentArchetype = undefined
}
function setFormat(value: string) {
  const format = value === 'all' ? undefined : (value as Format)
  dropOtherFormat(format, draft.format ?? format)
  draft.format = format
}
const onFormatKey = (event: KeyboardEvent) =>
  onRadioGroupKey(
    event,
    formatOptions.map((o) => o.value),
    formatValue.value,
    setFormat,
  )

// ---- Choices list only what exists in the selected format.
const deckChoices = computed(() =>
  props.decks.filter(
    (d) =>
      (!draft.format || d.format === draft.format) &&
      // My results: my decks. Team results: every deck, except teammates' archived ones.
      (d.owner.membershipId === props.viewer || (team && d.archivedAt === null)),
  ),
)
const deckLabel = (d: TeamDeck) =>
  [
    d.name,
    !draft.format && FORMATS[d.format],
    team && d.owner.membershipId !== props.viewer && d.owner.displayName,
    d.archivedAt !== null && 'archived',
  ]
    .filter(Boolean)
    .join(' · ')

const catalogFailed = ref(false)
async function loadArchetypes() {
  const format = draft.format
  catalogFailed.value = false
  try {
    const list = await loadFilterArchetypes(format)
    for (const a of list) formatOf.set(a.id, a.format)
    if (draft.format === format) catalog.value = list
  } catch {
    if (draft.format === format) catalogFailed.value = true
  }
}
watch(() => draft.format, loadArchetypes, { immediate: true })
async function retryArchetypes() {
  await loadArchetypes()
  // The alert holding the focused Try again button is gone now; keep focus in the sheet.
  if (!catalogFailed.value) dialog.value?.querySelector<HTMLElement>('#rs-f-own-input')?.focus()
}
// With All formats, a name can exist in several formats, so each option names its format.
const pickable = computed(() =>
  draft.format
    ? catalog.value.filter((a) => a.format === draft.format)
    : catalog.value.map((a) => ({ ...a, displayName: `${a.displayName} · ${FORMATS[a.format]}` })),
)
const formatLabel = computed(() => (draft.format ? FORMATS[draft.format] : 'all'))
function chip(id: string | undefined): DraftOpponent | null {
  if (!id) return null
  if (id === 'unknown') return { kind: 'unknown' }
  const displayName = catalog.value.find((a) => a.id === id)?.displayName ?? 'Selected archetype'
  return { kind: 'known', archetype: { id, displayName } }
}
const pickId = (value: DraftOpponent) => (value.kind === 'known' ? value.archetype.id : 'unknown')

// ---- Player (team view): everyone with matches under the other filters, former members too.
const players = useReport(
  '/reports/players',
  playersResponseSchema,
  () => ({ viewer: props.viewer, filters: { ...draft, player: undefined } }),
  () => (team ? {} : null),
)
// Each draft change reloads the list; keep the last good rows so the choice keeps its name.
const playerRows = shallowRef<PlayersResponse['rows']>([])
watch(players.data, (data) => data && (playerRows.value = data.rows))
function retryPlayers() {
  // Try again's alert goes away as the reload starts; keep focus in the sheet.
  dialog.value?.querySelector<HTMLElement>('#rs-f-player')?.focus()
  return players.reload()
}

function showResults() {
  // The deck list or an archetype catalog may have loaded after the format changed.
  dropOtherFormat(draft.format)
  emit('apply', { ...draft })
}
</script>

<template>
  <dialog
    ref="dialog"
    class="mt-sheet rs-sheet"
    aria-labelledby="rs-filters-title"
    @close="onNativeClose"
    @pointerdown="pressedBackdrop = $event.target === dialog"
    @click="onBackdropClick"
  >
    <div class="mt-sheet__header">
      <h2 id="rs-filters-title" class="mt-sheet__title">Filters</h2>
      <button class="mt-icon-button" type="button" aria-label="Close" @click="emit('close')">
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
    </div>
    <form class="rs-form" @submit.prevent="showResults">
      <div class="mt-field">
        <span id="rs-f-format" class="mt-label">Format</span>
        <div
          class="mt-segmented rs-seg4"
          role="radiogroup"
          aria-labelledby="rs-f-format"
          @keydown="onFormatKey"
        >
          <button
            v-for="o in formatOptions"
            :key="o.value"
            class="mt-segmented__option"
            type="button"
            role="radio"
            :data-value="o.value"
            :aria-checked="formatValue === o.value"
            :tabindex="formatValue === o.value ? 0 : -1"
            @click="setFormat(o.value)"
          >
            {{ o.label }}
          </button>
        </div>
      </div>

      <div v-if="team" class="mt-field">
        <label class="mt-label" for="rs-f-player">Player</label>
        <select id="rs-f-player" v-model="draft.player" class="mt-input rs-select">
          <option :value="undefined">All players</option>
          <option
            v-if="draft.player && !playerRows.some((r) => r.player.membershipId === draft.player)"
            :value="draft.player"
          >
            Selected player
          </option>
          <option
            v-for="r in playerRows"
            :key="r.player.membershipId"
            :value="r.player.membershipId"
          >
            {{ r.player.displayName }}{{ r.player.formerMember ? ' · former member' : '' }}
          </option>
        </select>
        <p v-if="players.status.value === 'failed'" class="mt-help" role="alert">
          Couldn't load the players.
          <button class="mt-button mt-button--tertiary" type="button" @click="retryPlayers">
            Try again
          </button>
        </p>
      </div>

      <div class="mt-field">
        <label class="mt-label" for="rs-f-deck">Saved deck</label>
        <select id="rs-f-deck" v-model="draft.deck" class="mt-input rs-select">
          <option :value="undefined">All decks</option>
          <option
            v-if="draft.deck && !deckChoices.some((d) => d.id === draft.deck)"
            :value="draft.deck"
          >
            Selected deck
          </option>
          <option v-for="d in deckChoices" :key="d.id" :value="d.id">{{ deckLabel(d) }}</option>
        </select>
      </div>

      <OpponentPicker
        :archetypes="pickable"
        :format-label="formatLabel"
        :value="chip(draft.ownArchetype)"
        label="Own archetype"
        clear-label="Clear own archetype"
        id-base="rs-f-own"
        placeholder="All archetypes"
        :allow-unknown="false"
        :allow-create="false"
        @select="draft.ownArchetype = pickId($event)"
        @clear="draft.ownArchetype = undefined"
      />
      <OpponentPicker
        :archetypes="pickable"
        :format-label="formatLabel"
        :value="chip(draft.opponentArchetype)"
        label="Opposing archetype"
        clear-label="Clear opposing archetype"
        id-base="rs-f-opp"
        placeholder="All archetypes, including Unknown"
        :allow-create="false"
        @select="draft.opponentArchetype = pickId($event)"
        @clear="draft.opponentArchetype = undefined"
      />
      <p v-if="catalogFailed" class="mt-help" role="alert">
        Couldn't load the archetypes.
        <button class="mt-button mt-button--tertiary" type="button" @click="retryArchetypes">
          Try again
        </button>
      </p>

      <p class="mt-help">
        <template v-if="!team">Team results also have a Player filter. </template>Choices only list
        what exists in the selected format.
      </p>
      <button class="mt-button mt-button--primary mt-button--block" type="submit">
        Show results
      </button>
      <button
        class="mt-button mt-button--tertiary"
        type="button"
        @click="emit('apply', { view: draft.view })"
      >
        Clear all filters
      </button>
    </form>
  </dialog>
</template>

<style scoped>
.mt-field {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-2);
}
.mt-sheet {
  background: var(--mt-color-surface-raised);
  border: var(--mt-border-width) solid var(--mt-color-border);
  box-shadow: var(--mt-shadow-raised);
}
.mt-sheet__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: var(--mt-control-height);
  padding: var(--mt-space-2) var(--mt-space-2) var(--mt-space-2) var(--mt-space-4);
  border-bottom: var(--mt-border-width) solid var(--mt-color-border);
}
.mt-sheet__title {
  margin: 0;
  font-size: var(--mt-text-md);
  font-weight: var(--mt-weight-semibold);
}
.rs-seg4 {
  grid-template-columns: repeat(4, 1fr);
}
.rs-select {
  padding-left: var(--mt-space-3);
}
.rs-form {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-5);
  padding: var(--mt-space-4);
}
.rs-form .mt-help {
  margin: 0;
}
/* A bottom sheet on mobile, centred on desktop, on a native modal <dialog> (mockup 43). */
dialog.rs-sheet {
  position: fixed;
  inset: auto 0 0;
  width: 100%;
  max-width: none;
  max-height: 90vh;
  max-height: 90dvh;
  margin: 0;
  padding: 0;
  overflow: auto;
  color: inherit;
  border-radius: var(--mt-radius-lg) var(--mt-radius-lg) 0 0;
}
dialog.rs-sheet::backdrop {
  background: var(--mt-color-overlay);
}
@media (min-width: 960px) {
  dialog.rs-sheet {
    inset: var(--mt-space-10) auto auto 50%;
    width: 480px;
    transform: translateX(-50%);
    border-radius: var(--mt-radius-lg);
  }
}
</style>

<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import type { Archetype } from '../../../shared/contracts/archetypes'
import { FORMATS, PLATFORMS, PLAY_CONTEXTS, type Format } from '../../../shared/contracts/common'
import type { TeamDeck } from '../../../shared/contracts/decks'
import type { Season } from '../../../shared/contracts/seasons'
import {
  playersResponseSchema,
  type PlayersResponse,
  type ReportFilters,
} from '../../../shared/contracts/reports'
import { useDialog } from '../../composables/useDialog'
import { loadFilterArchetypes, useReport } from '../../composables/useResults'
import type { Seasons } from '../../composables/useSeasons'
import type { DraftOpponent } from '../../composables/useMatchDraft'
import { onRadioGroupKey } from '../../lib/radio'
import { formatDay, formatDays } from '../../lib/seasonDates'
import OpponentPicker from '../logger/OpponentPicker.vue'

const props = defineProps<{
  filters: ReportFilters
  viewer: string
  /** Names the page has already loaded, by membership, for a chosen player the list doesn't have. */
  playerNames: ReadonlyMap<string, string>
  /** The team's decks, archived ones included (the page's deck list). */
  decks: readonly TeamDeck[]
  seasons: Seasons | null
  /** Whether to offer the match detail filters. */
  details: boolean
}>()
const emit = defineEmits<{ close: []; apply: [filters: ReportFilters]; clear: [] }>()

/** Edits stay in this draft until Show results; closing the sheet discards them. */
const draft = reactive<ReportFilters>({ ...props.filters })
const team = props.filters.view === 'team'
// The URL changed underneath (browser Back): close rather than apply a stale draft over it.
watch(
  () => props.filters,
  () => emit('close'),
)

const dialog = ref<HTMLDialogElement | null>(null)
const { open, close, on } = useDialog(dialog, {
  first: () => dialog.value?.querySelector<HTMLElement>('[role="radio"][tabindex="0"]'),
  onClose: () => emit('close'),
  tapOutside: true,
})
onMounted(() => open())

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
  if (format === draft.format) return
  dropOtherFormat(format, draft.format ?? format)
  draft.format = format
  draft.season = running.value?.id
  followRunning = true
}
const onFormatKey = (event: KeyboardEvent) =>
  onRadioGroupKey(
    event,
    formatOptions.map((o) => o.value),
    formatValue.value,
    setFormat,
  )

// ---- Season
const seasonList = computed(() => props.seasons?.inFormat(draft.format ?? null) ?? [])
const seasonStatus = computed(() => props.seasons?.status.value)
const running = computed(() => seasonList.value.find((s) => s.status === 'running'))
const seasonGone = computed(
  () => seasonStatus.value === 'ready' && !seasonList.value.some((s) => s.id === draft.season),
)
let followRunning = false
watch(
  () => running.value?.id,
  (id) => {
    if (followRunning) draft.season = id
  },
)
watch(
  () => props.seasons?.seasons.value.find((s) => s.id === draft.season)?.format,
  (format) => {
    if (!format || format === draft.format) return
    if (draft.format) draft.season = undefined
    else draft.format = format
  },
  { immediate: true },
)
const seasonDays = (s: Season) =>
  s.lastDay ? formatDays(s.startsOn, s.lastDay) : `from ${formatDay(s.startsOn)}`
const seasonHelp = computed(() => {
  if (!draft.format)
    return draft.season && seasonStatus.value !== 'ready'
      ? ''
      : 'All seasons. Pick a format to choose one of its seasons.'
  if (seasonStatus.value === 'loading') return 'Loading seasons…'
  if (seasonStatus.value === 'failed') return ''
  const name = FORMATS[draft.format]
  if (!seasonList.value.length) return `${name} has no seasons yet, so every match counts.`
  if (running.value && draft.season === running.value.id)
    return `${running.value.name} is running, so it's selected.`
  return running.value || draft.season
    ? ''
    : `No ${name} season is running today, so every match counts.`
})
const seasonSelect = ref<HTMLSelectElement | null>(null)
const seasonHelpLine = ref<HTMLElement | null>(null)
async function retrySeasons() {
  const loaded = await props.seasons?.load()
  await nextTick()
  const focusLost = [document.body, dialog.value].includes(document.activeElement as HTMLElement)
  if (loaded?.ok && focusLost) (seasonSelect.value ?? seasonHelpLine.value)?.focus()
}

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
/** False too when one of several formats failed: the list then can't say a name has no match. */
const catalogLoaded = ref(false)
async function loadArchetypes() {
  const format = draft.format
  catalogFailed.value = false
  catalogLoaded.value = false
  try {
    const { archetypes: list, complete } = await loadFilterArchetypes(format)
    for (const a of list) formatOf.set(a.id, a.format)
    if (draft.format !== format) return
    catalog.value = list
    catalogLoaded.value = complete
    catalogFailed.value = !complete
  } catch {
    if (draft.format === format) catalogFailed.value = true
  }
}
watch(() => draft.format, loadArchetypes, { immediate: true })
const choicesHelp = ref<HTMLElement | null>(null)
function retryArchetypes() {
  // Try again's alert goes away as the reload starts; keep focus in the sheet, on text, so a
  // repeated Enter presses nothing and a phone opens no keyboard.
  choicesHelp.value?.focus()
  return loadArchetypes()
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
  () => ({
    viewer: props.viewer,
    filters: { ...draft, player: undefined, ...(seasonGone.value && { season: undefined }) },
  }),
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
  if (seasonStatus.value === 'ready' && !seasonList.value.length) draft.season = undefined
  emit('apply', { ...draft })
}
</script>

<template>
  <dialog ref="dialog" class="mt-sheet rs-sheet" aria-labelledby="rs-filters-title" v-on="on">
    <div class="mt-sheet__header">
      <h2 id="rs-filters-title" class="mt-sheet__title">Filters</h2>
      <button class="mt-icon-button" type="button" aria-label="Close" @click="close">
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

      <div v-if="seasons" class="mt-field">
        <template v-if="seasonList.length">
          <label class="mt-label" for="rs-f-season">Season</label>
          <select
            id="rs-f-season"
            ref="seasonSelect"
            v-model="draft.season"
            class="mt-input rs-select"
            aria-describedby="rs-f-season-help"
            @change="followRunning = false"
          >
            <option :value="undefined">All seasons</option>
            <option v-if="draft.season && seasonGone" :value="draft.season">Deleted season</option>
            <option v-for="s in seasonList" :key="s.id" :value="s.id">
              {{ s.name }} · {{ seasonDays(s) }}
            </option>
          </select>
        </template>
        <span v-else class="mt-label">Season</span>
        <p id="rs-f-season-help" ref="seasonHelpLine" class="mt-help" role="status" tabindex="-1">
          {{ seasonHelp }}
        </p>
        <p
          v-if="(draft.format || draft.season) && seasonStatus === 'failed'"
          class="mt-help"
          role="alert"
        >
          Couldn't load the seasons.
          <button class="mt-button mt-button--tertiary" type="button" @click="retrySeasons">
            Try again
          </button>
        </p>
      </div>

      <div v-if="team" class="mt-field">
        <label class="mt-label" for="rs-f-player">Player</label>
        <select id="rs-f-player" v-model="draft.player" class="mt-input rs-select">
          <option :value="undefined">All players</option>
          <option
            v-if="draft.player && !playerRows.some((r) => r.player.membershipId === draft.player)"
            :value="draft.player"
          >
            {{ playerNames.get(draft.player) ?? 'Selected player' }}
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
        :list-loaded="catalogLoaded"
        :format-label="formatLabel"
        :value="chip(draft.ownArchetype)"
        label="Own archetype"
        list-label="Own archetypes"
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
        :list-loaded="catalogLoaded"
        :format-label="formatLabel"
        :value="chip(draft.opponentArchetype)"
        label="Opposing archetype"
        list-label="Opposing archetypes"
        clear-label="Clear opposing archetype"
        id-base="rs-f-opp"
        placeholder="All, including Unknown"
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

      <template v-if="details">
        <div class="mt-field">
          <label class="mt-label" for="rs-f-platform">Platform</label>
          <select id="rs-f-platform" v-model="draft.platform" class="mt-input rs-select">
            <option :value="undefined">All platforms</option>
            <option v-for="(label, value) in PLATFORMS" :key="value" :value="value">
              {{ label }}
            </option>
            <option value="not_set">Not set</option>
          </select>
        </div>
        <div class="mt-field">
          <label class="mt-label" for="rs-f-context">Play context</label>
          <select id="rs-f-context" v-model="draft.context" class="mt-input rs-select">
            <option :value="undefined">All play contexts</option>
            <option v-for="(label, value) in PLAY_CONTEXTS" :key="value" :value="value">
              {{ label }}
            </option>
            <option value="not_set">Not set</option>
          </select>
        </div>
      </template>

      <p ref="choicesHelp" class="mt-help" tabindex="-1">
        <template v-if="!team">Team results also have a Player filter. </template>Choices only list
        what exists in the selected format.
      </p>
      <button class="mt-button mt-button--primary mt-button--block" type="submit">
        Show results
      </button>
      <button class="mt-button mt-button--tertiary" type="button" @click="emit('clear')">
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
.rs-seg4 {
  grid-template-columns: repeat(4, 1fr);
}
/* Safari's own button padding pushes the four options past a 320px screen. */
.rs-seg4 .mt-segmented__option {
  padding-inline: 0;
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
/* The shared sheet (src/assets/sheet.css), a little shorter so the results stay in view. */
.mt-sheet__title {
  margin: 0;
}
dialog.rs-sheet {
  max-height: 90vh;
  max-height: 90dvh;
}
</style>

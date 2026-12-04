<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { FORMATS } from '../../shared/contracts/common'
import type { Archetype } from '../../shared/contracts/archetypes'
import type { Deck } from '../../shared/contracts/decks'
import { NOTE_MAX, type Match } from '../../shared/contracts/matches'
import { MATCH_FIELD_CODES as C } from '../../shared/domain/match-result'
import FieldError from '../components/FieldError.vue'
import GameEditor from '../components/logger/GameEditor.vue'
import DeckPicker from '../components/logger/DeckPicker.vue'
import OpponentPicker from '../components/logger/OpponentPicker.vue'
import { useMatchDraft } from '../composables/useMatchDraft'
import { createArchetype, loadCatalog, seedCatalog } from '../composables/useArchetypes'
import { initialDeck, rememberDeck } from '../composables/useRememberedDeck'
import { useSession } from '../composables/useSession'

const { bootstrap } = useSession()
const draft = useMatchDraft()
const opponentPicker = ref<InstanceType<typeof OpponentPicker> | null>(null)
const root = ref<HTMLFormElement | null>(null)

const decks = computed(() => bootstrap.value?.decks.filter((d) => d.archivedAt === null) ?? [])
const start = bootstrap.value ? initialDeck(bootstrap.value) : null
const unavailable = ref(start?.reason === 'unavailable')
if (start?.deck) draft.selectDeck(start.deck)
/** The draft owns the choice; the page only looks the full deck up for display. */
const selectedDeck = computed(() => decks.value.find((d) => d.id === draft.deck.value?.id) ?? null)

// The chosen deck's format catalog: the bootstrap's when it has it, else loaded once per visit.
for (const format of new Set(bootstrap.value?.archetypes.map((a) => a.format))) {
  seedCatalog(
    format,
    bootstrap.value!.archetypes.filter((a) => a.format === format),
  )
}
const catalog = ref<readonly Archetype[]>([])
const opponentProblem = ref<string | null>(null)
watch(
  () => selectedDeck.value?.format,
  async (format) => {
    catalog.value = []
    opponentProblem.value = null
    if (!format) return
    try {
      const list = await loadCatalog(format)
      if (selectedDeck.value?.format === format) catalog.value = list // ignore a superseded load
    } catch {
      if (selectedDeck.value?.format !== format) return // a superseded load's failure is moot
      opponentProblem.value =
        "Couldn't load the archetypes. Mark the opponent as Unknown, or reload the page to try again."
    }
  },
  { immediate: true },
)

/** Inline create (mockup 31): the server returns the existing archetype for a known name. */
const creating = ref(false)
async function createOpponent(displayName: string) {
  const format = selectedDeck.value?.format
  if (!format || draft.pending.value || creating.value) return
  opponentProblem.value = null
  creating.value = true
  try {
    const { archetype } = await createArchetype(format, displayName)
    const list = await loadCatalog(format)
    // The deck may have changed format meanwhile; never select another format's archetype.
    if (selectedDeck.value?.format !== format) return
    catalog.value = list
    draft.selectOpponent({
      kind: 'known',
      archetype: { id: archetype.id, displayName: archetype.displayName },
    })
  } catch {
    if (selectedDeck.value?.format === format) {
      opponentProblem.value = "Couldn't create the archetype. Check your connection and try again."
    }
  } finally {
    creating.value = false
  }
}
function selectOpponent(opponent: Parameters<typeof draft.selectOpponent>[0]) {
  opponentProblem.value = null
  draft.selectOpponent(opponent)
}

function chooseDeck(deck: Deck) {
  if (draft.pending.value) return // the draft ignores edits while saving; so does the preference
  unavailable.value = false
  draft.selectDeck(deck)
  if (bootstrap.value) rememberDeck(bootstrap.value, deck.id)
}

// Field copy from mockup 31; the server repeats the same codes, so both map here.
const COPY: Record<string, string> = {
  required_deckId: 'Choose a deck.',
  required_opponent: "Choose the opponent's archetype, or mark it as Unknown.",
  [C.gamesRequired]: 'Enter at least one game result, or switch to Match only.',
  [C.outcomeRequired]: 'Choose Win, Loss or Draw.',
  [C.drawConfirmationRequired]: 'Confirm the draw, or add the missing game.',
  [C.gamesAfterMatchDecided]:
    'This match was already decided after an earlier game. Undo the extra games.',
}
function errorFor(...paths: string[]) {
  for (const [path, problems] of Object.entries(draft.fieldErrors.value)) {
    if (paths.some((p) => path === p || path.startsWith(`${p}.`))) {
      const { code, message } = problems[0]!
      if (path === 'deckId' && code !== 'required') {
        return 'That deck is no longer available. Choose a deck.'
      }
      return COPY[`${code}_${path}`] ?? COPY[code] ?? message
    }
  }
  return undefined
}
const deckError = computed(() => errorFor('deckId'))
const opponentError = computed(() => errorFor('opponent'))
const resultError = computed(() => errorFor('games', 'outcome'))
const drawError = computed(() => errorFor('drawConfirmed'))
const noteError = computed(() => errorFor('note'))

/** The summary names what actually failed (mockup copy for the usual opponent + result case). */
const summary = computed(() => {
  const failed = [deckError, opponentError, resultError, drawError, noteError]
    .map((e) => e.value)
    .filter(Boolean)
  if (failed.length === 0) return null
  if (drawError.value && failed.length === 1) return drawError.value
  if (!deckError.value && !noteError.value && opponentError.value && resultError.value) {
    return "Choose the opponent's archetype and enter a result."
  }
  return failed.join(' ')
})

const saveAttempted = ref(false)
const noteOpen = ref(false)
const saved = ref<{ match: Match; deck: Deck } | null>(null)
// The "Saved" message belongs to the last match; the next entry's first edit retires it.
watch(
  () => draft.isEmpty.value,
  (empty) => {
    if (!empty) saved.value = null
  },
)

function savedTitle(match: Match) {
  const word = { W: 'Win', L: 'Loss', D: 'Draw' }[match.outcome]
  const w = match.games.filter((g) => g === 'W').length
  const l = match.games.filter((g) => g === 'L').length
  const score = match.mode === 'games' ? ` ${w}–${l}` : ''
  const vs = match.opponent.kind === 'known' ? match.opponent.archetype.displayName : 'Unknown'
  return `Saved: ${word}${score} vs ${vs}`
}

const focus = (selector: string) => root.value?.querySelector<HTMLElement>(selector)?.focus()

/** First invalid field, in form order (mockup 31: focus goes to the first invalid field). */
function focusFirstInvalid() {
  if (deckError.value) return focus('.mt-deck-picker')
  if (opponentError.value) return opponentPicker.value?.focus()
  if (resultError.value) return focus('.mt-results button:not([disabled])')
  if (drawError.value) return focus('.mt-check input')
  if (noteError.value) return focus('textarea')
}

async function onSubmit() {
  saveAttempted.value = true
  saved.value = null
  const deck = selectedDeck.value
  const match = await draft.save()
  await nextTick()
  if (match && deck) {
    saved.value = { match, deck }
    saveAttempted.value = false
    noteOpen.value = false
    await nextTick()
    opponentPicker.value?.focus() // the next entry starts at the opponent (mockup 31)
  } else if (summary.value) {
    if (noteError.value) noteOpen.value = true
    await nextTick()
    focusFirstInvalid()
  } else if (draft.failed.value) {
    focus('button[type="submit"]') // the fields were inert while saving, so focus fell out
  }
}

/** Leaving a non-empty draft asks first (FRONTEND_ARCHITECTURE §5). */
const LEAVE = 'Leave without saving this match?'
onBeforeRouteLeave(() => draft.isEmpty.value || window.confirm(LEAVE))
const onUnload = (event: BeforeUnloadEvent) => {
  if (!draft.isEmpty.value) event.preventDefault()
}
onMounted(() => window.addEventListener('beforeunload', onUnload))
onBeforeUnmount(() => window.removeEventListener('beforeunload', onUnload))
</script>

<template>
  <form
    ref="root"
    class="mt-logger"
    aria-labelledby="logger-title"
    novalidate
    @submit.prevent="onSubmit"
  >
    <h1 id="logger-title" class="mt-page-title">Log a match</h1>

    <template v-if="decks.length === 0">
      <div class="mt-alert mt-alert--info">
        <div class="mt-alert__body">
          <span class="mt-alert__title">Add a deck to start logging</span>
          <span>A deck is a name, a format and an archetype. No card list needed.</span>
        </div>
      </div>
      <RouterLink to="/decks" class="mt-button mt-button--primary mt-button--block"
        >Create a deck</RouterLink
      >
    </template>

    <template v-else>
      <!-- Always present, so the success message is announced when it appears. -->
      <div class="lg-status" role="status">
        <div v-if="saved" class="mt-alert mt-alert--success">
          <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 12.5 9.5 18 20 6.5" />
          </svg>
          <div class="mt-alert__body">
            <span class="mt-alert__title">{{ savedTitle(saved.match) }}</span>
            <span
              >{{ saved.deck.name }} · {{ FORMATS[saved.deck.format] }} ·
              <RouterLink :to="`/matches/${saved.match.id}`">View match</RouterLink></span
            >
          </div>
        </div>
      </div>
      <div v-if="summary" class="mt-alert mt-alert--danger" role="alert">
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7.5v5.5M12 16.5v.01" />
        </svg>
        <div class="mt-alert__body">
          <span class="mt-alert__title">Almost there</span>
          <span>{{ summary }}</span>
        </div>
      </div>
      <div v-else-if="draft.failed.value" class="mt-alert mt-alert--danger" role="alert">
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7.5v5.5M12 16.5v.01" />
        </svg>
        <div class="mt-alert__body">
          <span class="mt-alert__title">Couldn't save the match</span>
          <span>Your entry is still here. Check your connection and try again.</span>
        </div>
      </div>

      <div class="mt-logger__fields" :inert="draft.pending.value || undefined">
        <DeckPicker
          :decks="decks"
          :selected="selectedDeck"
          :unavailable="unavailable"
          :opponent-chosen="!!draft.opponent.value"
          :error="deckError"
          @select="chooseDeck"
        />
        <OpponentPicker
          ref="opponentPicker"
          :archetypes="catalog"
          :format-label="selectedDeck ? FORMATS[selectedDeck.format] : ''"
          :value="draft.opponent.value"
          :error="opponentError ?? opponentProblem ?? undefined"
          :creating="creating"
          @select="selectOpponent"
          @clear="draft.clearOpponent"
          @create="createOpponent"
        />
        <GameEditor :draft="draft" :save-attempted="saveAttempted" :error="resultError" />
        <div>
          <button
            class="mt-disclosure"
            type="button"
            :aria-expanded="noteOpen"
            aria-controls="note-panel"
            @click="noteOpen = !noteOpen"
          >
            <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
              <path :d="noteOpen ? 'm6 15 6-6 6 6' : 'M12 5v14M5 12h14'" /></svg
            >{{ noteOpen ? 'Note' : 'Add note' }} <span class="mt-help">(optional)</span>
          </button>
          <div id="note-panel" :hidden="!noteOpen">
            <textarea
              class="mt-textarea"
              aria-label="Note"
              :aria-invalid="noteError ? 'true' : undefined"
              :aria-describedby="noteError ? 'note-error note-help' : 'note-help'"
              :maxlength="NOTE_MAX"
              :value="draft.note.value"
              @input="draft.setNote(($event.target as HTMLTextAreaElement).value)"
            ></textarea>
            <FieldError v-if="noteError" id="note-error">{{ noteError }}</FieldError>
            <p id="note-help" class="mt-help">Teammates can read notes. Only you can edit them.</p>
          </div>
        </div>
      </div>

      <button
        class="mt-button mt-button--primary mt-button--block mt-button--save"
        :class="{ 'mt-button--pending': draft.pending.value }"
        :type="draft.pending.value ? 'button' : 'submit'"
        :aria-disabled="draft.pending.value || undefined"
        :aria-busy="draft.pending.value || undefined"
      >
        <span v-if="draft.pending.value" class="mt-spinner" aria-hidden="true"></span>
        {{ draft.pending.value ? 'Saving…' : draft.failed.value ? 'Try again' : 'Save match' }}
      </button>
    </template>
  </form>
</template>

<style scoped>
/* An empty live region must not take a flex gap of its own. */
.lg-status {
  display: contents;
}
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
.mt-logger {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-5);
  max-width: var(--mt-content-narrow);
  margin: 0 auto;
  padding: 0; /* AppShell's main already pads the page */
}
.mt-logger__fields[inert] {
  opacity: 0.6;
}
.mt-logger__fields {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-5);
}
</style>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { FORMATS } from '../../shared/contracts/common'
import type { Deck } from '../../shared/contracts/decks'
import { NOTE_MAX, type Match } from '../../shared/contracts/matches'
import { MATCH_FIELD_CODES as C } from '../../shared/domain/match-result'
import GameEditor from '../components/logger/GameEditor.vue'
import DeckPicker from '../components/logger/DeckPicker.vue'
import OpponentPicker from '../components/logger/OpponentPicker.vue'
import { useMatchDraft } from '../composables/useMatchDraft'
import { initialDeck, rememberDeck } from '../composables/useRememberedDeck'
import { useSession } from '../composables/useSession'

const { bootstrap } = useSession()
const draft = useMatchDraft()
const opponentPicker = ref<InstanceType<typeof OpponentPicker> | null>(null)

const decks = computed(() => bootstrap.value?.decks.filter((d) => d.archivedAt === null) ?? [])
const start = bootstrap.value ? initialDeck(bootstrap.value) : null
const selectedDeck = ref<Deck | null>(start?.deck ?? null)
const unavailable = ref(start?.reason === 'unavailable')
if (selectedDeck.value) draft.selectDeck(selectedDeck.value)

// shortcut: only the bootstrap's catalog (the remembered deck's format) until GET /archetypes
// has a contract (#94); a deck in another format can still log the opponent as Unknown.
const catalog = computed(() =>
  (bootstrap.value?.archetypes ?? []).filter((a) => a.format === selectedDeck.value?.format),
)

function chooseDeck(deck: Deck) {
  selectedDeck.value = deck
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
      if (path === 'deckId' && code !== 'required')
        return 'That deck is no longer available. Choose a deck.'
      return COPY[`${code}_${path}`] ?? COPY[code] ?? message
    }
  }
  return undefined
}
const deckError = computed(() => errorFor('deckId'))
const opponentError = computed(() => errorFor('opponent'))
const resultError = computed(() => errorFor('games', 'outcome'))
const onlyDrawMissing = computed(() => {
  const keys = Object.keys(draft.fieldErrors.value)
  return keys.length === 1 && keys[0] === 'drawConfirmed'
})

const saveAttempted = ref(false)
const noteOpen = ref(false)
const saved = ref<{ match: Match; deck: Deck } | null>(null)
const pendingState = computed(() => draft.pending.value)

function savedTitle({ match }: { match: Match }) {
  const word = { W: 'Win', L: 'Loss', D: 'Draw' }[match.outcome]
  const w = match.games.filter((g) => g === 'W').length
  const l = match.games.filter((g) => g === 'L').length
  const score = match.mode === 'games' ? ` ${w}–${l}` : ''
  const vs = match.opponent.kind === 'known' ? match.opponent.archetype.displayName : 'Unknown'
  return `Saved: ${word}${score} vs ${vs}`
}

async function onSubmit() {
  saveAttempted.value = true
  saved.value = null
  const deck = selectedDeck.value
  const match = await draft.save()
  if (match && deck) {
    saved.value = { match, deck }
    saveAttempted.value = false
    noteOpen.value = false
    await nextTick()
    opponentPicker.value?.focus() // the next entry starts at the opponent (mockup 31)
    return
  }
  await nextTick()
  if (!draft.failed.value || draft.failed.value.fieldErrors) {
    document.querySelector<HTMLElement>('.mt-logger [aria-invalid="true"]')?.focus()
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
  <form class="mt-logger" aria-labelledby="logger-title" novalidate @submit.prevent="onSubmit">
    <h1 id="logger-title" class="mt-page-title">Log a match</h1>

    <div v-if="decks.length === 0" class="mt-alert mt-alert--info">
      <div class="mt-alert__body">
        <span class="mt-alert__title">Add a deck to start logging</span>
        <span>A deck is a name, a format and an archetype. No card list needed.</span>
      </div>
    </div>
    <RouterLink
      v-if="decks.length === 0"
      to="/decks"
      class="mt-button mt-button--primary mt-button--block"
      >Create a deck</RouterLink
    >

    <template v-else>
      <div v-if="saved && draft.isEmpty.value" class="mt-alert mt-alert--success" role="status">
        <div class="mt-alert__body">
          <span class="mt-alert__title">{{ savedTitle(saved) }}</span>
          <span
            >{{ saved.deck.name }} · {{ FORMATS[saved.deck.format] }} ·
            <RouterLink :to="`/matches/${saved.match.id}`">View match</RouterLink></span
          >
        </div>
      </div>
      <div
        v-else-if="draft.failed.value && !draft.failed.value.fieldErrors"
        class="mt-alert mt-alert--danger"
        role="alert"
      >
        <div class="mt-alert__body">
          <span class="mt-alert__title">Couldn't save the match</span>
          <span>Your entry is still here. Check your connection and try again.</span>
        </div>
      </div>
      <div
        v-else-if="Object.keys(draft.fieldErrors.value).length"
        class="mt-alert mt-alert--danger"
        role="alert"
      >
        <div class="mt-alert__body">
          <span class="mt-alert__title">Almost there</span>
          <span>{{
            onlyDrawMissing
              ? 'Confirm the draw, or add the missing game.'
              : "Choose the opponent's archetype and enter a result."
          }}</span>
        </div>
      </div>

      <div class="mt-logger__fields" :inert="pendingState || undefined">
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
          :error="opponentError"
          @select="draft.selectOpponent"
          @clear="draft.clearOpponent"
        />
        <div>
          <GameEditor :draft="draft" :save-attempted="saveAttempted" />
          <p v-if="resultError" class="mt-error">{{ resultError }}</p>
        </div>
        <div>
          <button
            class="mt-disclosure"
            type="button"
            :aria-expanded="noteOpen"
            aria-controls="note-panel"
            @click="noteOpen = !noteOpen"
          >
            {{ noteOpen ? 'Note' : 'Add note' }} <span class="mt-help">(optional)</span>
          </button>
          <div id="note-panel" :hidden="!noteOpen">
            <textarea
              class="mt-textarea"
              aria-label="Note"
              aria-describedby="note-help"
              :maxlength="NOTE_MAX"
              :value="draft.note.value"
              @input="draft.setNote(($event.target as HTMLTextAreaElement).value)"
            ></textarea>
            <p id="note-help" class="mt-help">Teammates can read notes. Only you can edit them.</p>
          </div>
        </div>
      </div>

      <button
        class="mt-button mt-button--primary mt-button--block mt-button--save"
        :class="{ 'mt-button--pending': pendingState }"
        :type="pendingState ? 'button' : 'submit'"
        :aria-disabled="pendingState || undefined"
        :aria-busy="pendingState || undefined"
      >
        <span v-if="pendingState" class="mt-spinner" aria-hidden="true"></span>
        {{ pendingState ? 'Saving…' : draft.failed.value ? 'Try again' : 'Save match' }}
      </button>
    </template>
  </form>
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

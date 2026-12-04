<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { validateMatchResult, type GameResult } from '../../../shared/domain/match-result'
import type { useMatchDraft } from '../../composables/useMatchDraft'
import FieldError from '../FieldError.vue'

const props = defineProps<{
  draft: ReturnType<typeof useMatchDraft>
  /** The tie prompt also shows after a refused Save, not only after a drawn game (mockup 31). */
  saveAttempted: boolean
  /** A missing or invalid result (games or match outcome), shown under the controls. */
  error?: string | undefined
}>()

const RESULTS = [
  { value: 'W', word: 'Win', tone: 'win', icon: 'M4 12.5 9.5 18 20 6.5' },
  { value: 'L', word: 'Loss', tone: 'loss', icon: 'M6 6l12 12M18 6 6 18' },
  { value: 'D', word: 'Draw', tone: 'draw', icon: 'M5 9h14M5 15h14' },
] as const
const wordOf = (g: GameResult) => RESULTS.find((r) => r.value === g)!.word
const toneOf = (g: GameResult) => RESULTS.find((r) => r.value === g)!.tone

const games = computed(() => props.draft.games.value)
const next = computed(() => games.value.length + 1)
/** The score as the shared rules count it; a tie is scored as if confirmed, to show "1–1". */
const scored = computed(() => {
  const r = validateMatchResult({ mode: 'games', games: games.value, drawConfirmed: true })
  return r.ok ? r : null
})
const score = computed(() =>
  scored.value ? `${scored.value.gameWins}–${scored.value.gameLosses}` : '',
)
/** Game wins are level; `tied` is that state before the player confirms the draw. */
const level = computed(() => scored.value?.outcome === 'D')
const tied = computed(() => level.value && !props.draft.drawConfirmed.value)

const outcome = computed(() => {
  if (!scored.value) return { text: "Tap game 1's result", tone: 'pending' }
  if (tied.value) return { text: 'tied', tone: 'pending' }
  return { text: wordOf(scored.value.outcome), tone: toneOf(scored.value.outcome) }
})

const help = computed(() => {
  if (!props.draft.canAdd.value) return 'Match over: a side has 2 game wins. Undo to change a game.'
  const s = scored.value
  if (s && s.outcome !== 'D' && s.gameWins + s.gameLosses === 1) {
    const as = s.outcome === 'W' ? 'win' : 'loss'
    return `${score.value} can be saved as a ${as} (for example, time was called). Add game ${next.value} if it was played.`
  }
  return null
})

/** What a screen reader hears after each change (mockup 31's live region). */
const announcement = ref('')
async function announce(text: string) {
  announcement.value = '' // clear first, so an identical message is still announced
  await nextTick()
  announcement.value = text
}
function scoreLine() {
  if (!scored.value) return 'No games entered.'
  if (!props.draft.canAdd.value)
    return `Match over: ${wordOf(scored.value.outcome)} ${score.value}.`
  return `Score ${score.value}${tied.value ? ', tied' : ''}.`
}

const root = ref<HTMLElement | null>(null)
const focusIn = (selector: string) => root.value?.querySelector<HTMLElement>(selector)?.focus()

async function add(result: GameResult) {
  props.draft.addGame(result)
  await announce(`Game ${games.value.length}: ${wordOf(result)}. ${scoreLine()}`)
  // The result buttons disable once the match is decided; keep focus on something that stays.
  if (!props.draft.canAdd.value) focusIn('[data-undo]')
}
async function undo() {
  const removed = games.value.length
  props.draft.removeGame(removed - 1)
  await announce(`Game ${removed} removed. ${scoreLine()}`)
  // Undo disappears with the last game; the next result button is the natural next stop.
  if (games.value.length === 0) focusIn('.mt-results button')
}

const showDrawPrompt = computed(
  () =>
    props.draft.mode.value === 'games' &&
    level.value &&
    (games.value.at(-1) === 'D' || props.saveAttempted),
)
const drawError = computed(() => props.draft.fieldErrors.value.drawConfirmed?.[0]?.message)

/** Arrow keys move the choice within a radiogroup (WAI-ARIA radio pattern). */
function arrowStep(event: KeyboardEvent): -1 | 1 | 0 {
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') return 1
  if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') return -1
  return 0
}
function onModeKey(event: KeyboardEvent) {
  if (!arrowStep(event)) return
  event.preventDefault()
  const nextMode = props.draft.mode.value === 'games' ? 'match_only' : 'games'
  props.draft.setMode(nextMode)
  focusIn(`[data-mode="${nextMode}"]`)
}
function onOutcomeKey(event: KeyboardEvent) {
  const step = arrowStep(event)
  if (!step) return
  event.preventDefault()
  const at = RESULTS.findIndex((r) => r.value === props.draft.outcome.value)
  // With nothing chosen, Down/Right picks the first option and Up/Left the last (radio pattern).
  const next = at < 0 ? (step > 0 ? 0 : RESULTS.length - 1) : at + step
  const picked = RESULTS[(next + RESULTS.length) % RESULTS.length]!
  props.draft.setOutcome(picked.value)
  focusIn(`[data-outcome="${picked.value}"]`)
}
</script>

<template>
  <div ref="root" class="mt-field" role="group" aria-labelledby="result-label">
    <span id="result-label" class="mt-label">Result</span>
    <div class="mt-segmented" role="radiogroup" aria-labelledby="result-label" @keydown="onModeKey">
      <button
        v-for="m in [
          { mode: 'games', label: 'Games' },
          { mode: 'match_only', label: 'Match only' },
        ] as const"
        :key="m.mode"
        class="mt-segmented__option"
        type="button"
        role="radio"
        :data-mode="m.mode"
        :aria-checked="draft.mode.value === m.mode"
        :tabindex="draft.mode.value === m.mode ? 0 : -1"
        @click="draft.setMode(m.mode)"
      >
        {{ m.label }}
      </button>
    </div>

    <template v-if="draft.mode.value === 'games'">
      <p class="mt-sr-only" aria-live="polite" aria-atomic="true">{{ announcement }}</p>
      <div class="mt-score">
        <ol class="mt-sequence" aria-label="Games entered">
          <li
            v-for="(g, i) in games"
            :key="`${i}-${g}`"
            class="mt-game"
            :class="`mt-game--${toneOf(g)}`"
          >
            <span class="mt-sr-only">Game {{ i + 1 }}: {{ wordOf(g) }}</span
            ><small aria-hidden="true">G{{ i + 1 }}</small
            ><span class="mt-game__value" aria-hidden="true"
              >{{ g
              }}<svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
                <path :d="RESULTS.find((r) => r.value === g)!.icon" /></svg
            ></span>
          </li>
          <li v-if="draft.canAdd.value" class="mt-game mt-game--next" aria-hidden="true">
            <small>G{{ next }}</small
            ><span class="mt-game__value">?</span>
          </li>
        </ol>
        <span
          ><span v-if="score" class="mt-score__value">{{ score }}</span
          ><span class="mt-score__outcome" :class="`mt-outcome--${outcome.tone}`"
            >{{ score ? ' ' : '' }}{{ outcome.text }}</span
          ></span
        >
      </div>
      <div
        class="mt-results"
        role="group"
        :aria-label="draft.canAdd.value ? `Add game ${next} result` : 'Add game result'"
        :aria-describedby="error ? 'result-error' : undefined"
      >
        <button
          v-for="r in RESULTS"
          :key="r.value"
          class="mt-result"
          :class="`mt-result--${r.tone}`"
          type="button"
          :disabled="!draft.canAdd.value"
          @click="add(r.value)"
        >
          <svg class="mt-icon mt-icon--lg" viewBox="0 0 24 24" aria-hidden="true">
            <path :d="r.icon" /></svg
          >{{ r.word }}
        </button>
      </div>
      <p v-if="help" class="mt-help">{{ help }}</p>
      <button
        v-if="games.length"
        class="mt-button mt-button--tertiary"
        type="button"
        data-undo
        @click="undo"
      >
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M9 14 4 9l5-5" />
          <path d="M4 9h10a6 6 0 0 1 0 12h-3" /></svg
        >Undo game {{ games.length }}
      </button>
      <div
        v-if="showDrawPrompt"
        class="mt-alert mt-alert--warning"
        role="group"
        aria-labelledby="draw-title"
      >
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 9h14M5 15h14" />
        </svg>
        <div class="mt-alert__body">
          <span id="draw-title" class="mt-alert__title">Game wins are tied {{ score }}</span>
          <span>Did the match end in a draw? If a game is missing, add it instead.</span>
          <label class="mt-check">
            <input
              type="checkbox"
              :checked="draft.drawConfirmed.value"
              :aria-invalid="drawError ? 'true' : undefined"
              :aria-describedby="drawError ? 'draw-error' : undefined"
              @change="draft.confirmDraw(($event.target as HTMLInputElement).checked)"
            />
            Yes, the match ended in a draw
          </label>
          <FieldError v-if="drawError" id="draw-error">{{ drawError }}</FieldError>
        </div>
      </div>
    </template>

    <template v-else>
      <p class="mt-help">Record just the match result. No game results are saved.</p>
      <div
        class="mt-results"
        role="radiogroup"
        aria-label="Match result"
        :aria-invalid="error ? 'true' : undefined"
        :aria-describedby="error ? 'result-error' : undefined"
        @keydown="onOutcomeKey"
      >
        <button
          v-for="r in RESULTS"
          :key="r.value"
          class="mt-result"
          :class="`mt-result--${r.tone}`"
          type="button"
          role="radio"
          :data-outcome="r.value"
          :aria-checked="draft.outcome.value === r.value"
          :tabindex="(draft.outcome.value ?? 'W') === r.value ? 0 : -1"
          @click="draft.setOutcome(r.value)"
        >
          <svg class="mt-icon mt-icon--lg" viewBox="0 0 24 24" aria-hidden="true">
            <path :d="r.icon" /></svg
          >{{ r.word }}
        </button>
      </div>
    </template>
    <FieldError v-if="error" id="result-error">{{ error }}</FieldError>
  </div>
</template>

<style scoped>
.mt-field {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-2);
}
.mt-sequence {
  display: flex;
  flex-wrap: wrap;
  gap: var(--mt-space-2);
  list-style: none;
  margin: 0;
  padding: 0;
}
.mt-game {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 56px;
  border-radius: var(--mt-radius-md);
  border: var(--mt-border-width-strong) solid;
  font-weight: var(--mt-weight-bold);
  line-height: 1;
}
.mt-game small {
  font-size: 11px;
  font-weight: var(--mt-weight-semibold);
  margin-bottom: 4px;
}
.mt-game__value {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-size: var(--mt-text-lg);
}
.mt-game__value .mt-icon {
  width: 16px;
  height: 16px;
  stroke-width: 3;
}
.mt-game--win {
  background: var(--mt-color-win-soft);
  color: var(--mt-color-win-text);
  border-color: var(--mt-color-win);
}
.mt-game--loss {
  background: var(--mt-color-loss-soft);
  color: var(--mt-color-loss-text);
  border-color: var(--mt-color-loss);
}
.mt-game--draw {
  background: var(--mt-color-draw-soft);
  color: var(--mt-color-draw-text);
  border-color: var(--mt-color-draw);
  border-style: dashed;
}
.mt-game--next {
  background: transparent;
  color: var(--mt-color-text-subtle);
  border-color: var(--mt-color-border-strong);
  border-style: dashed;
}
.mt-score {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--mt-space-3);
}
.mt-score__value {
  font-size: var(--mt-text-2xl);
  font-weight: var(--mt-weight-bold);
  font-variant-numeric: tabular-nums;
  line-height: var(--mt-leading-tight);
}
.mt-score__outcome {
  font-size: var(--mt-text-md);
  font-weight: var(--mt-weight-semibold);
}
.mt-outcome--win {
  color: var(--mt-color-win-text);
}
.mt-outcome--loss {
  color: var(--mt-color-loss-text);
}
.mt-outcome--draw {
  color: var(--mt-color-draw-text);
}
.mt-outcome--pending {
  color: var(--mt-color-text-muted);
  font-weight: var(--mt-weight-regular);
}
.mt-results {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--mt-space-2);
}
.mt-result {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-height: var(--mt-result-height);
  border-radius: var(--mt-radius-md);
  border: var(--mt-border-width-strong) solid;
  background: var(--mt-color-surface);
  font-weight: var(--mt-weight-bold);
  font-size: var(--mt-text-lg);
  cursor: pointer;
  position: relative;
  transition:
    background-color var(--mt-duration-fast) var(--mt-easing),
    transform var(--mt-duration-fast) var(--mt-easing);
}
.mt-result:active {
  transform: scale(0.97);
}
.mt-result .mt-icon {
  stroke-width: 3;
}
.mt-result--win {
  color: var(--mt-color-win-text);
  border-color: var(--mt-color-win);
}
.mt-result--loss {
  color: var(--mt-color-loss-text);
  border-color: var(--mt-color-loss);
}
.mt-result--draw {
  color: var(--mt-color-draw-text);
  border-color: var(--mt-color-draw);
  border-style: dashed;
}
.mt-result--win[aria-checked='true'] {
  background: var(--mt-color-win);
  color: var(--mt-color-on-win);
}
.mt-result--loss[aria-checked='true'] {
  background: var(--mt-color-loss);
  color: var(--mt-color-on-loss);
}
.mt-result--draw[aria-checked='true'] {
  background: var(--mt-color-draw);
  color: var(--mt-color-on-draw);
  border-style: solid;
}
.mt-result[aria-checked='true']::after {
  content: '';
  position: absolute;
  top: 6px;
  right: 6px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: currentColor;
}
.mt-result[disabled] {
  background: var(--mt-color-surface-sunken);
  color: var(--mt-color-text-subtle);
  border-color: var(--mt-color-border);
  border-style: solid;
  cursor: not-allowed;
  transform: none;
}
.mt-check {
  display: flex;
  align-items: center;
  gap: var(--mt-space-3);
  min-height: var(--mt-touch-min);
  font-weight: var(--mt-weight-semibold);
  color: var(--mt-color-text);
  cursor: pointer;
}
.mt-check input {
  width: 24px;
  height: 24px;
  margin: 0;
  accent-color: var(--mt-color-accent);
}
@media (forced-colors: active) {
  .mt-result[aria-checked='true'],
  .mt-segmented__option[aria-checked='true'],
  .mt-option--active,
  .mt-tabbar a[aria-current='page'],
  .mt-sidebar a[aria-current='page'] {
    forced-color-adjust: none;
    background: Highlight;
    color: HighlightText;
    border-color: Highlight;
  }
  .mt-result[aria-checked='true']::after {
    background: HighlightText;
  }
  .mt-result[disabled] {
    color: GrayText;
    border-color: GrayText;
  }
}
</style>

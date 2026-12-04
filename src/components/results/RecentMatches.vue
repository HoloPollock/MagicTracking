<script setup lang="ts">
import type { ListedMatch } from '../../../shared/contracts/matches'
import { validateMatchResult } from '../../../shared/domain/match-result'

defineProps<{
  matches: ListedMatch[]
  team: boolean
  canLoadMore: boolean
  loadingMore: boolean
  moreFailed: boolean
}>()
defineEmits<{ loadMore: [] }>()

const WORDS = { W: 'Win', L: 'Loss', D: 'Draw' } as const
const TONES = { W: 'win', L: 'loss', D: 'draw' } as const
const logged = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** "W · Win 2–1", or "W · Win match only"; the letter and word mean it never relies on colour. */
function result(m: ListedMatch) {
  if (m.mode === 'match_only') return `${m.outcome} · ${WORDS[m.outcome]} match only`
  const scored = validateMatchResult({ mode: 'games', games: m.games, drawConfirmed: true })
  const score = scored.ok ? ` ${scored.gameWins}–${scored.gameLosses}` : ''
  return `${m.outcome} · ${WORDS[m.outcome]}${score}`
}
const opponent = (m: ListedMatch) =>
  m.opponent.kind === 'known' ? m.opponent.archetype.displayName : 'Unknown archetype'
const firstName = (name: string) => name.split(' ')[0]
</script>

<template>
  <div
    class="rs-table-wrap"
    tabindex="0"
    role="region"
    :aria-label="`Recent matches (${team ? 'team' : 'my'})`"
  >
    <table class="rs-table">
      <caption>
        Recent matches<span class="rs-swipe">Swipe sideways for more columns.</span
        ><span>{{
          team
            ? 'Newest first. You can edit only your own reports.'
            : 'Newest first. Tap View for details.'
        }}</span>
      </caption>
      <thead>
        <tr>
          <th scope="col">Logged</th>
          <th v-if="team" scope="col">Player</th>
          <th scope="col">Deck</th>
          <th scope="col">Opponent</th>
          <th scope="col">Result</th>
          <th scope="col"><span class="mt-sr-only">Actions</span></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="m in matches" :key="m.id">
          <th scope="row">{{ logged.format(new Date(m.loggedAt)) }}</th>
          <td v-if="team">{{ firstName(m.reporter.displayName) }}</td>
          <td>{{ m.deck.name }}</td>
          <td>{{ opponent(m) }}</td>
          <td>
            <span class="rs-outcome" :class="`rs-outcome--${TONES[m.outcome]}`">{{
              result(m)
            }}</span>
          </td>
          <td>
            <RouterLink :to="`/matches/${m.id}`"
              >View<span class="mt-sr-only">
                match from {{ logged.format(new Date(m.loggedAt)) }}</span
              ></RouterLink
            >
            <template v-if="m.isOwn">
              ·
              <RouterLink :to="`/matches/${m.id}?edit=1`"
                >Edit<span class="mt-sr-only">
                  match from {{ logged.format(new Date(m.loggedAt)) }}</span
                ></RouterLink
              >
            </template>
          </td>
        </tr>
      </tbody>
    </table>
    <div v-if="canLoadMore || moreFailed" class="rs-more">
      <span v-if="moreFailed" class="mt-help" role="alert">Couldn't load more matches.</span>
      <button
        class="mt-button mt-button--secondary"
        type="button"
        :aria-busy="loadingMore"
        :disabled="loadingMore"
        @click="$emit('loadMore')"
      >
        {{ moreFailed ? 'Try again' : 'Load more' }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.rs-table-wrap {
  /* Contains the absolutely positioned screen-reader text, so it can't widen the page. */
  position: relative;
  overflow-x: auto;
  border: var(--mt-border-width) solid var(--mt-color-border);
  border-radius: var(--mt-radius-lg);
  background: var(--mt-color-surface);
}
.rs-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--mt-text-sm);
  font-variant-numeric: tabular-nums;
}
caption {
  padding: var(--mt-space-3) var(--mt-space-4);
  text-align: left;
  font-size: var(--mt-text-md);
  font-weight: var(--mt-weight-semibold);
}
caption span {
  display: block;
  font-size: var(--mt-text-sm);
  font-weight: var(--mt-weight-regular);
  color: var(--mt-color-text-muted);
}
th,
td {
  padding: var(--mt-space-3);
  border-top: var(--mt-border-width) solid var(--mt-color-border);
  text-align: left;
  white-space: nowrap;
}
th:first-child {
  padding-left: var(--mt-space-4);
}
thead th {
  font-size: var(--mt-text-xs);
  font-weight: var(--mt-weight-semibold);
  color: var(--mt-color-text-muted);
  background: var(--mt-color-surface-sunken);
}
tbody th {
  font-weight: var(--mt-weight-semibold);
}
tbody tr:hover {
  background: var(--mt-color-surface-sunken);
}
.rs-outcome {
  font-weight: var(--mt-weight-semibold);
}
.rs-outcome--win {
  color: var(--mt-color-win-text);
}
.rs-outcome--loss {
  color: var(--mt-color-loss-text);
}
.rs-outcome--draw {
  color: var(--mt-color-draw-text);
}
a {
  display: inline-flex;
  align-items: center;
  min-width: var(--mt-touch-min);
  min-height: var(--mt-touch-min);
  padding: 0 var(--mt-space-2);
  color: var(--mt-color-accent-text);
}
.rs-more {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--mt-space-3);
  padding: var(--mt-space-3);
  border-top: var(--mt-border-width) solid var(--mt-color-border);
}
@media (min-width: 960px) {
  .rs-swipe {
    display: none;
  }
}
</style>

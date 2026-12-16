<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import type { ListedMatch } from '../../../shared/contracts/matches'
import { RESULT_TONES, RESULT_WORDS, scoreGames } from '../../lib/results'

const props = defineProps<{
  matches: ListedMatch[]
  team: boolean
  canLoadMore: boolean
  loadingMore: boolean
  moreFailed: boolean
  loadMore: () => Promise<void>
}>()

const logged = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** "W · Win 2–1", or "W · Win match only"; the letter and word mean it never relies on colour. */
function result(m: ListedMatch) {
  if (m.mode === 'match_only') return `${m.outcome} · ${RESULT_WORDS[m.outcome]} match only`
  const scored = scoreGames(m.games)
  return `${m.outcome} · ${RESULT_WORDS[m.outcome]}${scored ? ` ${scored.text}` : ''}`
}
const rows = computed(() =>
  props.matches.map((m) => ({
    m,
    when: logged.format(new Date(m.loggedAt)),
    result: result(m),
    // The mockup shows first names in the team list.
    player: m.reporter.displayName.split(' ')[0],
    opponent: m.opponent.kind === 'known' ? m.opponent.archetype.displayName : 'Unknown archetype',
  })),
)

const region = ref<HTMLElement | null>(null)
const announcement = ref('')
async function onLoadMore() {
  const before = props.matches.length
  // Clear first so a second page with the same count is announced again.
  announcement.value = ''
  await props.loadMore()
  await nextTick()
  const added = props.matches.length - before
  if (added > 0) announcement.value = `${added} more ${added === 1 ? 'match' : 'matches'} loaded.`
  // The button is gone after the last page; keep focus in the table rather than on the page body.
  if (!props.canLoadMore && !props.moreFailed) region.value?.focus()
}
</script>

<template>
  <div
    ref="region"
    class="rs-table-wrap"
    tabindex="0"
    role="region"
    :aria-label="`Recent matches (${team ? 'team' : 'my'})`"
  >
    <table class="rs-table">
      <caption>
        Recent matches<span class="rs-swipe">Swipe sideways for more columns.</span
        ><span>{{
          team ? 'Newest first. You can edit only your own reports.' : 'Newest first.'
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
        <tr v-for="row in rows" :key="row.m.id">
          <th scope="row">{{ row.when }}</th>
          <td v-if="team">{{ row.player }}</td>
          <td>{{ row.m.deck.name }}</td>
          <td>
            {{ row.opponent }}
            <!-- A former member keeps their stored name, as the Player column does for a reporter. -->
            <span v-if="row.m.opponentMember" class="rs-sub"
              >Teammate: {{ row.m.opponentMember.displayName }}</span
            >
          </td>
          <td>
            <span class="rs-outcome" :class="`rs-outcome--${RESULT_TONES[row.m.outcome]}`">{{
              row.result
            }}</span>
          </td>
          <td>
            <RouterLink :to="{ name: 'match', params: { id: row.m.id } }"
              >View<span class="mt-sr-only"> match from {{ row.when }}</span></RouterLink
            >
            <template v-if="row.m.isOwn">
              <span aria-hidden="true">·</span>
              <RouterLink :to="{ name: 'match', params: { id: row.m.id }, query: { edit: '1' } }"
                >Edit<span class="mt-sr-only"> match from {{ row.when }}</span></RouterLink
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
        :aria-disabled="loadingMore"
        @click="onLoadMore"
      >
        {{ moreFailed ? 'Try again' : 'Load more' }}
      </button>
    </div>
    <p class="mt-sr-only" aria-live="polite">{{ announcement }}</p>
  </div>
</template>

<style scoped src="./results-table.css"></style>

<style scoped>
th,
td {
  text-align: left;
}
.rs-sub {
  display: block;
  font-size: var(--mt-text-sm);
  color: var(--mt-color-text-muted);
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
</style>

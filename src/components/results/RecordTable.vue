<script setup lang="ts">
import { computed, ref } from 'vue'
import { percent } from '../../lib/results'

export interface RecordRow {
  key: string
  label: string
  formerMember?: boolean
  wins: number
  losses: number
  draws: number
  decisive: number
  winRate: number | null
  /** Players only: the Wilson interval. Deck and matchup rows never carry one (PRODUCT_DESIGN §8). */
  ci?: { lower: number; upper: number } | null
}

const props = defineProps<{
  title: string
  subtitle: string
  firstHeader: string
  regionLabel: string
  rows: RecordRow[]
  showCi?: boolean
  swipeHint?: boolean
}>()

type SortKey = 'decisive' | 'winRate'
/** Most decisive first by default (mockup 43 notes); both columns sort on their header button. */
const sortKey = ref<SortKey>('decisive')
const descending = ref(true)
function sortBy(key: SortKey) {
  descending.value = sortKey.value === key ? !descending.value : true
  sortKey.value = key
}
const ariaSort = (key: SortKey) =>
  sortKey.value === key ? (descending.value ? 'descending' : 'ascending') : undefined
/** Rows without decisive matches have no win % and always sort last on it; ties go by name. */
const sorted = computed(() =>
  [...props.rows].sort((a, b) => {
    const x = a[sortKey.value]
    const y = b[sortKey.value]
    if (x === null || y === null)
      return (x === null ? 1 : 0) - (y === null ? 1 : 0) || a.label.localeCompare(b.label)
    return (descending.value ? y - x : x - y) || a.label.localeCompare(b.label)
  }),
)
</script>

<template>
  <div class="rs-table-wrap" tabindex="0" role="region" :aria-label="regionLabel">
    <table class="rs-table">
      <caption>
        {{
          title
        }}<span>{{ subtitle }}</span
        ><span v-if="swipeHint" class="rs-swipe">Swipe sideways for more columns.</span>
      </caption>
      <thead>
        <tr>
          <th scope="col">{{ firstHeader }}</th>
          <th scope="col">W–L–D</th>
          <th scope="col" :aria-sort="ariaSort('winRate')">
            <button class="rs-sort" type="button" @click="sortBy('winRate')">
              Win %
              <svg
                v-if="sortKey === 'winRate'"
                class="rs-sort__icon"
                :class="{ 'rs-sort__icon--up': !descending }"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path d="M6 9l6 6 6-6" />
              </svg>
            </button>
          </th>
          <th v-if="showCi" scope="col"><abbr title="95% confidence interval">95% CI</abbr></th>
          <th scope="col" :aria-sort="ariaSort('decisive')">
            <button class="rs-sort" type="button" @click="sortBy('decisive')">
              Decisive
              <svg
                v-if="sortKey === 'decisive'"
                class="rs-sort__icon"
                :class="{ 'rs-sort__icon--up': !descending }"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path d="M6 9l6 6 6-6" />
              </svg>
            </button>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in sorted" :key="row.key">
          <th scope="row">
            {{ row.label }}
            <span v-if="row.formerMember" class="mt-badge">Former member</span>
          </th>
          <td>{{ row.wins }}–{{ row.losses }}–{{ row.draws }}</td>
          <td v-if="row.winRate !== null">{{ percent(row.winRate) }}%</td>
          <td v-else>
            <span class="rs-muted" aria-hidden="true">—</span
            ><span class="mt-sr-only">No decisive matches</span>
          </td>
          <template v-if="showCi">
            <td v-if="row.ci">{{ percent(row.ci.lower) }}–{{ percent(row.ci.upper) }}%</td>
            <td v-else>
              <span class="rs-muted" aria-hidden="true">—</span
              ><span class="mt-sr-only">No interval</span>
            </td>
          </template>
          <td>{{ row.decisive }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped src="./results-table.css"></style>

<style scoped>
th,
td {
  text-align: right;
}
th:first-child {
  min-width: 128px;
  white-space: normal;
}
.rs-muted {
  color: var(--mt-color-text-subtle);
}
.rs-sort {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  min-height: var(--mt-touch-min);
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.rs-sort__icon {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
}
.rs-sort__icon--up {
  transform: rotate(180deg);
}
</style>

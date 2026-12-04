<script setup lang="ts">
import { computed, ref } from 'vue'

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

const pct = (rate: number) => (rate * 100).toFixed(1)
const descending = ref(true)
/** Sorted by win %, rows without decisive matches always last. */
const sorted = computed(() =>
  [...props.rows].sort((a, b) => {
    if (a.winRate === null || b.winRate === null)
      return (a.winRate === null ? 1 : 0) - (b.winRate === null ? 1 : 0)
    return descending.value ? b.winRate - a.winRate : a.winRate - b.winRate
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
          <th scope="col" :aria-sort="descending ? 'descending' : 'ascending'">
            <button class="rs-sort" type="button" @click="descending = !descending">
              Win %
              <svg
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
          <th scope="col">Decisive</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in sorted" :key="row.key">
          <th scope="row">
            {{ row.label }}
            <span v-if="row.formerMember" class="mt-badge">Former member</span>
          </th>
          <td>{{ row.wins }}–{{ row.losses }}–{{ row.draws }}</td>
          <td v-if="row.winRate !== null">{{ pct(row.winRate) }}%</td>
          <td v-else>
            <span class="rs-muted" aria-hidden="true">—</span
            ><span class="mt-sr-only">No decisive matches</span>
          </td>
          <template v-if="showCi">
            <td v-if="row.ci">{{ pct(row.ci.lower) }}–{{ pct(row.ci.upper) }}%</td>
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
  text-align: right;
  white-space: nowrap;
}
th:first-child {
  min-width: 128px;
  padding-left: var(--mt-space-4);
  text-align: left;
  white-space: normal;
}
tbody th {
  font-weight: var(--mt-weight-semibold);
}
thead th {
  font-size: var(--mt-text-xs);
  font-weight: var(--mt-weight-semibold);
  color: var(--mt-color-text-muted);
  background: var(--mt-color-surface-sunken);
}
tbody tr:hover {
  background: var(--mt-color-surface-sunken);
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
@media (min-width: 960px) {
  .rs-swipe {
    display: none;
  }
}
</style>

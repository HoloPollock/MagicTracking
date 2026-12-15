<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import type { SummaryResponse } from '../../../shared/contracts/reports'
import { percent } from '../../lib/results'

const props = defineProps<{
  summary: SummaryResponse
  team: boolean
  /** The team switch (#422): whether games between teammates are counted. */
  includeTeammates: boolean
  label: string
}>()
const helpOpen = ref(false)
const helpId = useId()

const pc = (rate: number) => `${percent(rate)}%`
const record = computed(
  () => `${props.summary.wins}–${props.summary.losses}–${props.summary.draws}`,
)
const countLabel = computed(() => {
  const noun = props.team ? 'report' : 'match'
  return props.summary.total === 1 ? noun : props.team ? 'reports' : 'matches'
})
</script>

<template>
  <section class="rs-stat">
    <h2 class="rs-stat__label">{{ label }}</h2>
    <template v-if="summary.winRate !== null">
      <p class="rs-stat__value">{{ pc(summary.winRate) }}</p>
      <p class="rs-stat__ci">
        <abbr title="95% confidence interval">95% CI</abbr>{{ ' '
        }}<strong>{{ pc(summary.ciLower) }} – {{ pc(summary.ciUpper) }}</strong>
      </p>
      <div aria-hidden="true">
        <div class="rs-ci-bar">
          <span class="rs-ci-bar__mid" />
          <span
            class="rs-ci-bar__range"
            :style="{ left: pc(summary.ciLower), right: pc(1 - summary.ciUpper) }"
          />
          <span class="rs-ci-bar__point" :style="{ left: pc(summary.winRate) }" />
        </div>
        <div class="rs-ci-scale"><span>0%</span><span>50%</span><span>100%</span></div>
      </div>
    </template>
    <template v-else>
      <p class="rs-stat__value rs-stat__value--none">No win % yet</p>
      <p class="mt-help">Win % appears after the first win or loss.</p>
    </template>
    <p class="rs-record">
      <span
        ><strong>{{ record }}</strong> W–L–D</span
      >
      <span
        ><strong>{{ summary.total }}</strong> {{ countLabel }}</span
      >
      <span
        ><strong>{{ summary.decisive }}</strong> decisive</span
      >
    </p>
    <p class="mt-help">Win % = wins ÷ (wins + losses). Draws are not counted.</p>
    <div v-if="team" class="mt-alert mt-alert--info">
      <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="9" cy="8" r="3.5" />
        <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
        <path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6" />
      </svg>
      <div class="mt-alert__body">
        <span v-if="includeTeammates"
          >Counts player reports, not unique matches. A match between two teammates can appear
          twice, once from each side.</span
        >
        <span v-else
          >Counts player reports, not unique matches. Matches marked as against a teammate are left
          out; a match only one side marked still counts once.</span
        >
      </div>
    </div>
    <button
      class="rs-disclosure"
      type="button"
      :aria-expanded="helpOpen"
      :aria-controls="helpId"
      @click="helpOpen = !helpOpen"
    >
      <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
        <path v-if="helpOpen" d="M6 15l6-6 6 6" />
        <template v-else>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5.5M12 7.5v.01" />
        </template>
      </svg>
      How to read these numbers
    </button>
    <div :id="helpId" class="rs-help" :hidden="!helpOpen">
      <ul>
        <li>
          <strong>Win %</strong> is wins ÷ (wins + losses). Draws are shown in the record but left
          out of win %.
        </li>
        <li>
          <strong>95% CI</strong> is a Wilson interval from decisive matches only. It describes this
          sample. It does not allow for repeat opponents, deck or player differences, or teammates'
          reports of the same match, so it can't prove one deck or player is better.
        </li>
        <li v-if="!team || includeTeammates">
          <strong>Team totals</strong> are player reports. A match between two teammates is logged
          by each of them, so it can count twice.
        </li>
        <li v-else>
          <strong>Team totals</strong> are player reports. Matches marked as against a teammate are
          left out unless you include them; a match only one side marked still counts once.
        </li>
        <li>Results reflect what the team chose to test, not the wider metagame.</li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.rs-stat {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-3);
  padding: var(--mt-space-4);
  background: var(--mt-color-surface);
  border: var(--mt-border-width) solid var(--mt-color-border);
  border-radius: var(--mt-radius-lg);
}
.rs-stat p {
  margin: 0;
}
.rs-stat__label {
  margin: 0;
  font-size: var(--mt-text-sm);
  font-weight: var(--mt-weight-semibold);
  color: var(--mt-color-text-muted);
}
.rs-stat__value {
  font-size: var(--mt-text-3xl);
  font-weight: var(--mt-weight-bold);
  font-variant-numeric: tabular-nums;
  line-height: 1;
}
.rs-stat__value--none {
  font-size: var(--mt-text-xl);
  color: var(--mt-color-text-muted);
}
.rs-stat__ci {
  font-size: var(--mt-text-sm);
  color: var(--mt-color-text-muted);
  font-variant-numeric: tabular-nums;
}
.rs-stat__ci strong,
.rs-record strong {
  color: var(--mt-color-text);
}
.rs-ci-bar {
  position: relative;
  height: 12px;
  border-radius: var(--mt-radius-pill);
  background: var(--mt-color-surface-sunken);
  border: var(--mt-border-width) solid var(--mt-color-border);
}
.rs-ci-bar__range {
  position: absolute;
  border-radius: var(--mt-radius-pill);
  top: 1px;
  bottom: 1px;
  background: var(--mt-color-accent-soft);
  border: var(--mt-border-width) solid var(--mt-color-accent);
}
.rs-ci-bar__point {
  position: absolute;
  top: -4px;
  width: 4px;
  height: 18px;
  margin-left: -2px;
  border-radius: 2px;
  background: var(--mt-color-accent);
}
.rs-ci-bar__mid {
  position: absolute;
  left: 50%;
  top: -3px;
  bottom: -3px;
  width: 1px;
  background: var(--mt-color-border-strong);
}
.rs-ci-scale {
  display: flex;
  justify-content: space-between;
  font-size: var(--mt-text-xs);
  color: var(--mt-color-text-subtle);
  font-variant-numeric: tabular-nums;
}
.rs-record {
  display: flex;
  flex-wrap: wrap;
  gap: var(--mt-space-1) var(--mt-space-4);
  font-size: var(--mt-text-sm);
  color: var(--mt-color-text-muted);
  font-variant-numeric: tabular-nums;
}
.rs-record strong {
  font-size: var(--mt-text-md);
}
.rs-disclosure {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: var(--mt-space-2);
  min-height: var(--mt-touch-min);
  padding: 0 var(--mt-space-1);
  border: 0;
  background: transparent;
  color: var(--mt-color-accent-text);
  font: inherit;
  font-weight: var(--mt-weight-semibold);
  cursor: pointer;
}
.rs-help {
  padding: var(--mt-space-3) var(--mt-space-4);
  border-radius: var(--mt-radius-md);
  background: var(--mt-color-surface-sunken);
  font-size: var(--mt-text-sm);
  color: var(--mt-color-text-muted);
}
.rs-help ul {
  margin: 0;
  padding-left: var(--mt-space-5);
}
</style>

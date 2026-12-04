<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { Archetype } from '../../shared/contracts/archetypes'
import { FORMATS } from '../../shared/contracts/common'
import { summaryResponseSchema, type ReportFilters } from '../../shared/contracts/reports'
import AlertBox from '../components/AlertBox.vue'
import ResultsSummary from '../components/results/ResultsSummary.vue'
import { loadCatalog } from '../composables/useArchetypes'
import { useDecks } from '../composables/useDecks'
import { filtersToQuery, parseFilters, useReport } from '../composables/useResults'
import { useSession } from '../composables/useSession'

const route = useRoute()
const router = useRouter()
const { bootstrap } = useSession()
const viewer = () => bootstrap.value?.viewer.membershipId ?? ''

/** Filters live in the URL (FRONTEND_ARCHITECTURE §6); invalid values are dropped with a notice. */
const parsed = computed(() => parseFilters(route.query))
const filters = computed(() => parsed.value.filters)
const droppedNotice = ref(false)
watch(
  parsed,
  ({ filters, dropped }) => {
    if (dropped.length === 0) return
    droppedNotice.value = true
    // The results page owns this query; only report filters belong in it.
    void router.replace({ query: filtersToQuery(filters) })
  },
  { immediate: true },
)

function show(next: ReportFilters) {
  droppedNotice.value = false
  void router.push({ query: filtersToQuery(next) })
}
function setView(view: ReportFilters['view']) {
  if (view === filters.value.view) return
  // A player filter only applies to the team view (PRODUCT_DESIGN §8).
  show({ ...filters.value, view, player: view === 'team' ? filters.value.player : undefined })
}
function onViewKey(event: KeyboardEvent) {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
  event.preventDefault()
  const next = filters.value.view === 'my' ? 'team' : 'my'
  setView(next)
  ;(event.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-view="${next}"]`)?.focus()
}
const hasFilters = computed(() =>
  Object.keys(filtersToQuery(filters.value)).some((k) => k !== 'view'),
)
const viewGroup = ref<HTMLElement | null>(null)
async function clearFilters() {
  show({ view: filters.value.view })
  // The Clear button unmounts with the filters; keep keyboard focus on the page.
  await nextTick()
  viewGroup.value?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
}

const key = () => ({ viewer: viewer(), filters: filters.value })
const { data: summary, status, reload } = useReport('/reports/summary', summaryResponseSchema, key)

// Names for the "Showing …" line: decks from the team list, archetypes from the format catalog.
const decks = useDecks(viewer)
const catalog = shallowRef<Archetype[]>([])
watch(
  () => filters.value.deck,
  (deck) => deck && void decks.load(),
  { immediate: true },
)
watch(
  () => filters.value.format,
  async (format) => {
    catalog.value = []
    if (!format) return
    const list = await loadCatalog(format).catch(() => [])
    // A slower catalog for an earlier format must not replace the current one.
    if (filters.value.format === format) catalog.value = list
  },
  { immediate: true },
)
const archetypeName = (id: string) =>
  catalog.value.find((a) => a.id === id)?.displayName ?? 'Selected archetype'
const filterNames = computed(() => {
  const f = filters.value
  const names: string[] = []
  // shortcut: no player names until the player comparison loads them (#160 part 2).
  if (f.player) names.push('One player')
  if (f.format) names.push(FORMATS[f.format])
  if (f.deck) names.push(decks.decks.value.find((d) => d.id === f.deck)?.name ?? 'Selected deck')
  if (f.ownArchetype) names.push(archetypeName(f.ownArchetype))
  if (f.opponentArchetype) {
    names.push(
      f.opponentArchetype === 'unknown'
        ? 'Unknown opponents'
        : `vs ${archetypeName(f.opponentArchetype)}`,
    )
  }
  return names
})
const summaryLabel = computed(
  () =>
    `${filters.value.view === 'team' ? 'Team' : 'My'} win rate · ${
      filterNames.value.length ? filterNames.value.join(' · ') : 'all formats'
    }`,
)
</script>

<template>
  <div class="rs-page">
    <div class="rs-head">
      <h1 class="mt-page-title">Results</h1>
      <div
        ref="viewGroup"
        class="mt-segmented"
        role="radiogroup"
        aria-label="Whose results"
        @keydown="onViewKey"
      >
        <button
          v-for="v in [
            { view: 'my', label: 'My results' },
            { view: 'team', label: 'Team results' },
          ] as const"
          :key="v.view"
          class="mt-segmented__option"
          type="button"
          role="radio"
          :data-view="v.view"
          :aria-checked="filters.view === v.view"
          :tabindex="filters.view === v.view ? 0 : -1"
          @click="setView(v.view)"
        >
          {{ v.label }}
        </button>
      </div>
    </div>

    <AlertBox v-if="droppedNotice" tone="info" title="Some filters were removed">
      The link had a filter that isn't valid, so it was left out.
    </AlertBox>

    <div class="rs-filterbar">
      <span class="mt-help" role="status">{{
        hasFilters ? `Showing ${filterNames.join(' · ')}` : 'All formats, all decks'
      }}</span>
      <button
        v-if="hasFilters"
        class="mt-button mt-button--tertiary"
        type="button"
        @click="clearFilters"
      >
        Clear filters
      </button>
    </div>

    <div
      v-if="status === 'loading'"
      class="rs-loading"
      role="status"
      aria-busy="true"
      aria-label="Loading results"
    >
      <span class="mt-skeleton" />
    </div>
    <div v-else-if="status === 'failed'" class="mt-alert mt-alert--danger" role="alert">
      <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7.5v5.5M12 16.5v.01" />
      </svg>
      <div class="mt-alert__body">
        <span class="mt-alert__title">Couldn't load results</span>
        <span>Check your connection, then try again.</span>
        <span>
          <button class="mt-button mt-button--tertiary" type="button" @click="reload">
            Try again
          </button>
        </span>
      </div>
    </div>
    <template v-else-if="summary">
      <div v-if="summary.total === 0 && hasFilters" class="rs-empty">
        <strong>No matches for these filters</strong>
        <span class="mt-help">Try another deck or format.</span>
        <button class="mt-button mt-button--secondary" type="button" @click="clearFilters">
          Clear filters
        </button>
      </div>
      <div v-else-if="summary.total === 0" class="mt-alert mt-alert--info">
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 20V10M12 20V4M19 20v-7" />
        </svg>
        <div class="mt-alert__body">
          <span class="mt-alert__title">No matches yet</span>
          <span>Results appear after you log your first match.</span>
          <span><RouterLink to="/">Log a match</RouterLink></span>
        </div>
      </div>
      <ResultsSummary
        v-else
        :summary="summary"
        :team="filters.view === 'team'"
        :label="summaryLabel"
      />
    </template>
  </div>
</template>

<style scoped>
.rs-page {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-5);
  max-width: var(--mt-content-wide);
  margin: 0 auto;
}
.rs-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--mt-space-3);
}
.rs-head h1 {
  margin: 0;
}
.rs-head .mt-segmented {
  min-width: 240px;
}
.rs-filterbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--mt-space-2);
}
.rs-filterbar .mt-help {
  margin: 0;
}
.rs-loading .mt-skeleton {
  width: 100%;
  height: 190px;
}
.mt-alert .mt-button--tertiary {
  padding-left: 0;
}
.rs-empty strong {
  color: var(--mt-color-text-muted);
}
.rs-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--mt-space-2);
  padding: var(--mt-space-6) var(--mt-space-4);
  text-align: center;
  background: var(--mt-color-surface);
  border: var(--mt-border-width) solid var(--mt-color-border);
  border-radius: var(--mt-radius-lg);
}
</style>

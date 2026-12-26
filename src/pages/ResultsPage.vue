<script setup lang="ts">
import { computed, nextTick, reactive, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { Archetype } from '../../shared/contracts/archetypes'
import { FORMATS, PLATFORMS, PLAY_CONTEXTS } from '../../shared/contracts/common'
import type { ListedMatch } from '../../shared/contracts/matches'
import {
  matchupsResponseSchema,
  playersResponseSchema,
  summaryResponseSchema,
  teammateGamesQuerySchema,
  type MatchupsResponse,
  type ReportFilters,
} from '../../shared/contracts/reports'
import AlertBox from '../components/AlertBox.vue'
import FiltersSheet from '../components/results/FiltersSheet.vue'
import RecentMatches from '../components/results/RecentMatches.vue'
import RecordTable, { type RecordRow } from '../components/results/RecordTable.vue'
import ResultsSummary from '../components/results/ResultsSummary.vue'
import { useDecks } from '../composables/useDecks'
import { useFlag } from '../composables/useFlag'
import {
  filtersToQuery,
  loadFilterArchetypes,
  parseFilters,
  useRecentMatches,
  useReport,
} from '../composables/useResults'
import { takeDeletedNotice } from '../composables/useMatch'
import { useSeasons } from '../composables/useSeasons'
import { useSession } from '../composables/useSession'
import { onToggleRadioKey } from '../lib/radio'
import { formatDay, formatDays } from '../lib/seasonDates'

const route = useRoute()
const router = useRouter()
/** Left by match details after a delete (mockup 71); this page mounts afresh, so data refetches. */
const deleted = takeDeletedNotice()
const { bootstrap } = useSession()
const viewer = () => bootstrap.value?.viewer.membershipId ?? ''

const seasonsOn = useFlag('seasons')
const detailsOn = useFlag('matchDetails')
/** Filters live in the URL (FRONTEND_ARCHITECTURE §6); invalid values are dropped with a notice. */
const parsed = computed(() => {
  const query = { ...route.query }
  if (!seasonsOn.value) delete query.season
  if (!detailsOn.value) {
    delete query.platform
    delete query.context
  }
  return parseFilters(query)
})
const filters = computed(() => parsed.value.filters)
/** Team view only: games between teammates are left out unless this is on (#411, mockup #417). */
const includeTeammates = computed(
  () =>
    filters.value.view === 'team' &&
    (teammateGamesQuerySchema.safeParse(route.query).data?.includeTeammateGames ?? false),
)
const toQuery = (f: ReportFilters, include: boolean) => ({
  ...filtersToQuery(f),
  ...(include && f.view === 'team' && { includeTeammateGames: 'true' }),
})
const droppedNotice = ref(false)
watch(
  parsed,
  ({ filters, dropped }) => {
    if (dropped.length === 0) return
    droppedNotice.value = true
    // The results page owns this query; only report filters belong in it.
    void router.replace({ query: toQuery(filters, includeTeammates.value) })
  },
  { immediate: true },
)

const seasons = useSeasons()
watch(seasonsOn, (on) => on && void seasons.load(), { immediate: true })
const season = computed(() => seasons.seasons.value.find((s) => s.id === filters.value.season))
const seasonGone = computed(
  () => !!filters.value.season && seasons.status.value === 'ready' && !season.value,
)
const checkingSeason = computed(
  () =>
    !!filters.value.season &&
    (seasons.status.value === 'loading' ||
      (!!season.value && season.value.format !== filters.value.format)),
)
const filtersOpen = ref(false)
watch(
  [season, () => filters.value.format, filtersOpen],
  ([known, format, editing]) => {
    if (editing || !known || known.format === format) return
    if (format) droppedNotice.value = true
    const next = format ? { season: undefined } : { format: known.format }
    void router.replace({ query: toQuery({ ...filters.value, ...next }, includeTeammates.value) })
  },
  { immediate: true },
)

function show(next: ReportFilters, include = includeTeammates.value) {
  droppedNotice.value = false
  return router.push({ query: toQuery(next, include) })
}
function setView(view: ReportFilters['view']) {
  if (view === filters.value.view) return
  // A player filter only applies to the team view (PRODUCT_DESIGN §8).
  show({ ...filters.value, view, player: view === 'team' ? filters.value.player : undefined })
}
function onViewKey(event: KeyboardEvent) {
  onToggleRadioKey(event, () => {
    const next = filters.value.view === 'my' ? 'team' : 'my'
    setView(next)
    return next
  })
}
const hasFilters = computed(() =>
  Object.keys(filtersToQuery(filters.value)).some((k) => k !== 'view'),
)
const viewGroup = ref<HTMLElement | null>(null)
async function clearFilters() {
  show({ view: filters.value.view }, false)
  // The Clear button unmounts with the filters; keep keyboard focus on the page.
  await nextTick()
  viewGroup.value?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
}

function showAllSeasons() {
  show({ ...filters.value, season: undefined })
  filtersButton.value?.focus()
}

const filtersButton = ref<HTMLButtonElement | null>(null)
function openFilters() {
  void decks.load()
  if (seasonsOn.value) void seasons.load()
  filtersOpen.value = true
}
async function closeFilters(next?: ReportFilters, include?: boolean) {
  if (next) await show(next, include)
  filtersOpen.value = false
  await nextTick()
  filtersButton.value?.focus()
}

const key = () =>
  checkingSeason.value || seasonGone.value ? null : { viewer: viewer(), filters: filters.value }
const team = computed(() => filters.value.view === 'team')
/** Adds the switch to a report's params; the match list never follows it. */
const withTeammates =
  (extra: () => Record<string, string> | null) => (): Record<string, string> | null => {
    const params = extra()
    return params && includeTeammates.value ? { ...params, includeTeammateGames: 'true' } : params
  }
const {
  data: summary,
  status,
  reload,
} = useReport(
  '/reports/summary',
  summaryResponseSchema,
  key,
  withTeammates(() => ({})),
)
/** The count line under the switch; hidden while results load (mockup #417). */
const excluded = computed(() =>
  status.value === 'ready' ? summary.value?.excludedTeammateGames : undefined,
)
const onlyTeammateGames = computed(() => summary.value?.total === 0 && !!excluded.value)
const empty = computed(() => summary.value?.total === 0 && !excluded.value)

// Names for the "Showing …" line: decks from the team list, archetypes from the format catalog.
const decks = useDecks(viewer)
const catalog = shallowRef<Archetype[]>([])
watch(
  () => filters.value.deck,
  (deck) => deck && void decks.load(),
  { immediate: true },
)
const catalogKey = () =>
  filters.value.ownArchetype || filters.value.opponentArchetype
    ? (filters.value.format ?? 'all')
    : ''
watch(
  catalogKey,
  async (k) => {
    catalog.value = []
    if (!k) return
    const list = await loadFilterArchetypes(filters.value.format).then(
      (loaded) => loaded.archetypes,
      () => [],
    )
    // A slower catalog for an earlier selection must not replace the current one.
    if (catalogKey() === k) catalog.value = list
  },
  { immediate: true },
)
const archetypeName = (id: string) =>
  catalog.value.find((a) => a.id === id)?.displayName ?? 'Selected archetype'
const filterNames = computed(() => {
  const f = filters.value
  const names: string[] = []
  if (f.player) names.push(playerNames.get(f.player) ?? 'Selected player')
  if (f.format) names.push(FORMATS[f.format])
  if (f.season) {
    names.push(season.value?.name ?? (seasonGone.value ? 'Deleted season' : 'Selected season'))
  } else if (f.format && seasons.inFormat(f.format).length) names.push('All seasons')
  if (f.deck) names.push(decks.decks.value.find((d) => d.id === f.deck)?.name ?? 'Selected deck')
  if (f.ownArchetype) names.push(archetypeName(f.ownArchetype))
  if (f.opponentArchetype) {
    names.push(
      f.opponentArchetype === 'unknown'
        ? 'vs Unknown archetype'
        : `vs ${archetypeName(f.opponentArchetype)}`,
    )
  }
  if (f.platform) names.push(f.platform === 'not_set' ? 'Platform not set' : PLATFORMS[f.platform])
  if (f.context)
    names.push(f.context === 'not_set' ? 'Play context not set' : PLAY_CONTEXTS[f.context])
  return names
})
// Grouped tables (mockup 43): My view groups by deck or own archetype, unless one deck is chosen;
// the team view compares players. Every report shares the same filters as the summary.
const groupBy = ref<'deck' | 'ownArchetype'>('deck')
const groupTitle = computed(() => (groupBy.value === 'deck' ? 'By saved deck' : 'By own archetype'))
const onGroupKey = (event: KeyboardEvent) =>
  onToggleRadioKey(
    event,
    () => (groupBy.value = groupBy.value === 'deck' ? 'ownArchetype' : 'deck'),
  )
const own = useReport('/reports/matchups', matchupsResponseSchema, key, () =>
  team.value || filters.value.deck ? null : { groupBy: groupBy.value },
)
const opponents = useReport(
  '/reports/matchups',
  matchupsResponseSchema,
  key,
  withTeammates(() => ({ groupBy: 'opponentArchetype' })),
)
const players = useReport(
  '/reports/players',
  playersResponseSchema,
  key,
  withTeammates(() => (team.value ? {} : null)),
)
const recent = useRecentMatches(key)
// Every player named by a loaded report or match, kept so the filter's name doesn't flicker on a reload.
const playerNames = reactive(new Map<string, string>())
const nameAll = (players: ListedMatch['reporter'][]) => {
  for (const p of players) playerNames.set(p.membershipId, p.displayName)
}
watch(players.data, (data) => data && nameAll(data.rows.map((r) => r.player)))
watch(recent.items, (items) => nameAll(items.map((m) => m.reporter)))
watch(viewer, () => playerNames.clear())
const tables = [own, opponents, players, recent]
const tablesFailed = computed(() =>
  (onlyTeammateGames.value ? [recent] : tables).some((r) => r.status.value === 'failed'),
)
function reloadTables() {
  for (const r of tables) if (r.status.value === 'failed') void r.reload()
}

function matchupRows(res: MatchupsResponse | null): RecordRow[] | null {
  return (
    res?.rows.map((r) => ({
      ...r,
      key: r.group.kind === 'unknown' ? 'unknown' : r.group.id,
      label:
        r.group.kind === 'deck'
          ? r.group.name
          : r.group.kind === 'archetype'
            ? r.group.displayName
            : 'Unknown archetype',
    })) ?? null
  )
}
const ownRows = computed(() => matchupRows(own.data.value))
const opponentRows = computed(() => matchupRows(opponents.data.value))
const playerRows = computed<RecordRow[]>(
  () =>
    players.data.value?.rows.map(({ player, summary: s }) => ({
      ...s,
      key: player.membershipId,
      label: player.displayName,
      formerMember: player.formerMember,
      ci: s.ciLower === null ? null : { lower: s.ciLower, upper: s.ciUpper },
    })) ?? [],
)
const onlySeason = computed(() => {
  const alone = Object.keys(filtersToQuery(filters.value)).every((k) =>
    ['view', 'format', 'season'].includes(k),
  )
  return alone ? season.value : undefined
})
const seasonEmptyText = computed(() => {
  if (!onlySeason.value) return ''
  const { startsOn, lastDay, status } = onlySeason.value
  if (lastDay && status === 'ended')
    return `It ran ${formatDays(startsOn, lastDay)}. No matches were logged on those days.`
  const who = team.value ? 'the team logs' : 'you log'
  return lastDay
    ? `It runs ${formatDays(startsOn, lastDay)}. Matches ${who} on those days count here.`
    : `It runs from ${formatDay(startsOn)}. Matches ${who} from that day count here.`
})
const scope = computed(() =>
  filterNames.value.length ? filterNames.value.join(' · ') : 'all formats',
)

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
          :data-value="v.view"
          :aria-checked="filters.view === v.view"
          :tabindex="filters.view === v.view ? 0 : -1"
          @click="setView(v.view)"
        >
          {{ v.label }}
        </button>
      </div>
    </div>
    <div role="status">
      <div v-if="deleted" class="mt-alert mt-alert--success">
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="m5 12 5 5 9-10" />
        </svg>
        <div class="mt-alert__body">
          <span class="mt-alert__title">Match deleted</span><span>{{ deleted }}</span>
        </div>
      </div>
    </div>

    <FiltersSheet
      v-if="filtersOpen"
      :filters="filters"
      :viewer="viewer()"
      :player-names="playerNames"
      :decks="decks.decks.value"
      :seasons="seasonsOn ? seasons : null"
      :details="detailsOn"
      @close="closeFilters()"
      @apply="closeFilters"
      @clear="closeFilters({ view: filters.view }, false)"
    />

    <AlertBox v-if="droppedNotice" tone="info" title="Some filters were removed">
      The link had a filter that isn't valid, so it was left out.
    </AlertBox>

    <div class="rs-filterbar">
      <button
        ref="filtersButton"
        class="mt-button mt-button--secondary"
        type="button"
        aria-haspopup="dialog"
        @click="openFilters"
      >
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="11" cy="11" r="6" />
          <path d="m20 20-4.5-4.5" />
        </svg>
        Filters
      </button>
      <span class="mt-help" role="status">{{
        hasFilters ? `Showing ${filterNames.join(' · ')}` : 'All formats, all decks'
      }}</span>
      <button
        v-if="filters.season && !seasonGone"
        class="mt-button mt-button--tertiary"
        type="button"
        @click="showAllSeasons"
      >
        Show all seasons
      </button>
      <button
        v-if="hasFilters"
        class="mt-button mt-button--tertiary"
        type="button"
        @click="clearFilters"
      >
        Clear filters
      </button>
    </div>

    <div v-if="team && !seasonGone" class="rs-switch">
      <label class="mt-check"
        ><input
          type="checkbox"
          role="switch"
          :checked="includeTeammates"
          aria-describedby="rs-teammate-count"
          @change="show(filters, ($event.target as HTMLInputElement).checked)"
        />
        Include games between teammates</label
      >
      <p id="rs-teammate-count" class="mt-help" role="status">
        <template v-if="status === 'ready' && includeTeammates"
          >Including games between teammates. Each one can count twice, once from each
          side.</template
        >
        <template v-else-if="excluded === 0">No games between teammates to leave out.</template>
        <template v-else-if="excluded === 1"
          >Leaving out <strong>1</strong> report of a game between teammates.</template
        >
        <template v-else-if="excluded !== undefined"
          >Leaving out <strong>{{ excluded }}</strong> reports of games between teammates.</template
        >
      </p>
    </div>

    <div v-if="seasonGone" class="rs-empty">
      <strong>This season no longer exists</strong>
      <span class="mt-help"
        >It may have been deleted. Every match still counts when results show all seasons.</span
      >
      <button class="mt-button mt-button--secondary" type="button" @click="showAllSeasons">
        Show all seasons
      </button>
    </div>
    <div
      v-else-if="checkingSeason || status === 'loading'"
      class="rs-loading"
      role="status"
      aria-busy="true"
      aria-label="Loading results"
    >
      <span class="mt-skeleton" />
      <span class="mt-skeleton" />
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
      <div v-if="empty && onlySeason" class="rs-empty">
        <strong>No matches in {{ onlySeason.name }}</strong>
        <span class="mt-help">{{ seasonEmptyText }}</span>
        <button class="mt-button mt-button--secondary" type="button" @click="showAllSeasons">
          Show all seasons
        </button>
      </div>
      <div v-else-if="empty && hasFilters" class="rs-empty">
        <strong>No matches for these filters</strong>
        <span class="mt-help">Try other filters.</span>
        <button class="mt-button mt-button--secondary" type="button" @click="clearFilters">
          Clear filters
        </button>
      </div>
      <div v-else-if="empty" class="mt-hint">
        <p class="mt-hint__title">No matches yet</p>
        <p class="mt-help">Results appear after you log your first match.</p>
        <RouterLink class="mt-button mt-button--tertiary" :to="{ name: 'logger' }"
          >Log a match</RouterLink
        >
      </div>
      <template v-else>
        <div v-if="onlyTeammateGames" class="mt-hint">
          <p class="mt-hint__title">
            Only games between teammates {{ hasFilters ? 'for these filters' : 'so far' }}
          </p>
          <p class="mt-help">Turn on “Include games between teammates” to count them.</p>
        </div>
        <ResultsSummary
          v-else
          :summary="summary"
          :team="team"
          :include-teammates="includeTeammates"
          :label="summaryLabel"
        />
        <div
          v-if="!team && !filters.deck"
          class="mt-segmented rs-group"
          role="radiogroup"
          aria-label="Group my results by"
          @keydown="onGroupKey"
        >
          <button
            v-for="g in [
              { group: 'deck', label: 'By saved deck' },
              { group: 'ownArchetype', label: 'By own archetype' },
            ] as const"
            :key="g.group"
            class="mt-segmented__option"
            type="button"
            role="radio"
            :data-value="g.group"
            :aria-checked="groupBy === g.group"
            :tabindex="groupBy === g.group ? 0 : -1"
            @click="groupBy = g.group"
          >
            {{ g.label }}
          </button>
        </div>
        <div class="rs-grid">
          <RecordTable
            v-if="team && players.data.value && !onlyTeammateGames"
            title="Players"
            :subtitle="`Player reports · ${scope}`"
            first-header="Player"
            region-label="Players (team)"
            :rows="playerRows"
            show-ci
            swipe-hint
          />
          <RecordTable
            v-if="ownRows"
            :title="groupTitle"
            :subtitle="`My results · ${scope}`"
            :first-header="groupBy === 'deck' ? 'Deck' : 'Own archetype'"
            :region-label="`${groupTitle} (my)`"
            :rows="ownRows"
          />
          <RecordTable
            v-if="opponentRows && !onlyTeammateGames"
            title="By opposing archetype"
            :subtitle="`${team ? 'Team reports' : 'My results'} · ${scope}`"
            first-header="Opponent"
            :region-label="`By opposing archetype (${team ? 'team' : 'my'})`"
            :rows="opponentRows"
          />
          <p v-if="tablesFailed" class="mt-help rs-wide" role="alert">
            Some tables couldn't load.
            <button class="mt-button mt-button--tertiary" type="button" @click="reloadTables">
              Try again
            </button>
          </p>
          <RecentMatches
            v-if="recent.status.value === 'ready'"
            class="rs-wide"
            :matches="recent.items.value"
            :team="team"
            :can-load-more="recent.nextCursor.value !== null"
            :loading-more="recent.more.value === 'loading'"
            :more-failed="recent.more.value === 'failed'"
            :load-more="recent.loadMore"
          />
        </div>
      </template>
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
.rs-switch {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-1);
}
.rs-switch .mt-help {
  margin: 0;
}
.rs-loading {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-4);
}
.rs-loading .mt-skeleton {
  width: 100%;
  height: 160px;
}
.rs-loading .mt-skeleton:first-child {
  height: 190px;
}
.mt-alert .mt-button--tertiary {
  padding-left: 0;
}
.rs-grid {
  display: grid;
  /* minmax(0, …) lets wide tables scroll inside their wrapper instead of widening the page. */
  grid-template-columns: minmax(0, 1fr);
  gap: var(--mt-space-5);
}
@media (min-width: 960px) {
  .rs-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
  }
  .rs-wide {
    grid-column: 1 / -1;
  }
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

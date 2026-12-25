<script setup lang="ts">
import { computed, nextTick, ref, shallowRef } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router'
import { FORMATS, formatSchema } from '../../shared/contracts/common'
import type { Season } from '../../shared/contracts/seasons'
import AlertBox from '../components/AlertBox.vue'
import DeleteSeason from '../components/seasons/DeleteSeason.vue'
import SeasonSheet from '../components/seasons/SeasonSheet.vue'
import TimeZoneSheet from '../components/seasons/TimeZoneSheet.vue'
import { useSeasons } from '../composables/useSeasons'
import { useSession } from '../composables/useSession'
import { nextAfter } from '../lib/seasonChanges'
import { formatDay, formatDays, formatTimeZone } from '../lib/seasonDates'

const { bootstrap } = useSession()
const canManage = computed(() => bootstrap.value?.capabilities.canManageSeasons ?? false)
const seasons = useSeasons()
const { status, stale, timeZone, load, inFormat } = seasons
void load()

const STATUS = { upcoming: 'Upcoming', running: 'Running', ended: 'Ended' } as const
const groups = computed(() =>
  formatSchema.options
    .map((format) => ({ format, seasons: inFormat(format) }))
    .filter((group) => group.seasons.length),
)
const range = (s: Season) =>
  s.lastDay ? formatDays(s.startsOn, s.lastDay) : `From ${formatDay(s.startsOn)} · no last day`

const heading = ref<HTMLElement | null>(null)
const retrying = ref(false)
async function retry() {
  if (retrying.value) return
  retrying.value = true
  await load()
  retrying.value = false
  if (status.value === 'ready' && !stale.value) heading.value?.focus()
}

const newButton = ref<HTMLButtonElement | null>(null)
type Dialog =
  { kind: 'form'; season: Season | null } | { kind: 'delete'; season: Season } | { kind: 'zone' }
const dialog = shallowRef<Dialog | null>(null)
let opener: HTMLElement | null = null
const sheet = ref<InstanceType<typeof SeasonSheet> | null>(null)
const notice = ref<{ title: string; text: string } | null>(null)
function open(next: Dialog, event: Event) {
  opener = event.currentTarget as HTMLElement
  notice.value = null
  dialog.value = next
}
async function close() {
  dialog.value = null
  await nextTick()
  const target = opener?.isConnected ? opener : (newButton.value ?? heading.value)
  // The first season swaps this button behind the open sheet; Safari won't focus it before layout.
  target?.getBoundingClientRect()
  target?.focus()
}
function onSaved(season: Season, verb: 'added' | 'saved') {
  const { name, format, startsOn, endsOn, lastDay } = season
  const next = nextAfter(startsOn, inFormat(format))
  notice.value = {
    title: `${name} ${verb}`,
    text: !lastDay
      ? `It runs from ${formatDay(startsOn)}, with no last day.`
      : `It runs ${formatDays(startsOn, lastDay)}${lastDay !== endsOn && next ? `, until ${next.name} starts` : ''}.`,
  }
  void close()
}
async function onDeleted({ name }: Season) {
  notice.value = {
    title: `${name} deleted`,
    text: 'Results have regrouped. No matches were deleted.',
  }
  dialog.value = null
  await nextTick()
  heading.value?.focus()
}
function onTimeZoneChanged(zone: string) {
  notice.value = {
    title: 'Timezone changed',
    text: `Seasons now start and end at midnight in ${formatTimeZone(zone)}.`,
  }
  void close()
}

function guardSheet() {
  if (!sheet.value?.dirty) return
  sheet.value.requestClose()
  return false
}
onBeforeRouteUpdate(guardSheet)
onBeforeRouteLeave(guardSheet)
</script>

<template>
  <div class="tm-page">
    <div class="tm-head">
      <h1 ref="heading" class="mt-page-title" tabindex="-1">Seasons</h1>
      <button
        v-if="canManage && groups.length"
        ref="newButton"
        class="mt-button mt-button--primary"
        type="button"
        aria-haspopup="dialog"
        @click="open({ kind: 'form', season: null }, $event)"
      >
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 5v14M5 12h14" /></svg
        >New season
      </button>
    </div>

    <div class="tm-live" role="status">
      <AlertBox v-if="notice" tone="success" :title="notice.title">{{ notice.text }}</AlertBox>
    </div>
    <div class="tm-live" role="status">
      <p v-if="stale" class="mt-help">
        Couldn't refresh the list, so it may be out of date.
        <button
          class="mt-button mt-button--tertiary"
          type="button"
          :aria-busy="retrying || undefined"
          @click="retry"
        >
          Try again
        </button>
      </p>
    </div>

    <template v-if="status === 'failed'">
      <AlertBox tone="danger" title="Couldn't load seasons"
        >Check your connection and try again.</AlertBox
      >
      <button
        class="mt-button mt-button--primary mt-button--block"
        type="button"
        :aria-busy="retrying || undefined"
        @click="retry"
      >
        Try again
      </button>
    </template>

    <div
      v-if="status === 'loading' || (status === 'failed' && retrying)"
      class="tm-section"
      role="status"
      aria-busy="true"
    >
      <span class="mt-sr-only">Loading seasons</span>
      <span class="mt-skeleton" style="height: 196px"></span>
      <span class="mt-skeleton" style="height: 132px"></span>
    </div>

    <template v-else-if="status === 'ready' && !groups.length">
      <div class="mt-hint">
        <p class="mt-hint__title">No seasons yet</p>
        <p class="mt-help">
          A season is a named date range for one format. Matches count in the season that covers the
          day they were logged.
          {{
            canManage
              ? 'Add one to see results for just those dates.'
              : 'Admins can add them. Until then, results count every match.'
          }}
        </p>
      </div>
      <button
        v-if="canManage"
        ref="newButton"
        class="mt-button mt-button--primary mt-button--block"
        type="button"
        aria-haspopup="dialog"
        @click="open({ kind: 'form', season: null }, $event)"
      >
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 5v14M5 12h14" /></svg
        >New season
      </button>
    </template>

    <template v-else-if="status === 'ready'">
      <p class="mt-help">
        A season is a named date range for one format. Matches count in the season that covers the
        day they were logged.
        {{ canManage ? '' : 'Only admins can add or change seasons.' }}
      </p>
      <section
        v-for="group in groups"
        :key="group.format"
        class="tm-section"
        :aria-labelledby="`seasons-${group.format}`"
      >
        <h2 :id="`seasons-${group.format}`">{{ FORMATS[group.format] }}</h2>
        <ul class="tm-list">
          <li
            v-for="s in group.seasons"
            :key="s.id"
            class="mt-deck-picker mt-deck-picker--static tm-row"
          >
            <span class="mt-deck-picker__body"
              ><span class="mt-deck-picker__name">{{ s.name }}</span>
              <span class="mt-deck-picker__meta"
                ><span class="mt-badge">{{ STATUS[s.status] }}</span> {{ range(s) }}</span
              ></span
            ><span v-if="canManage" class="tm-row-actions">
              <button
                class="mt-button mt-button--tertiary"
                type="button"
                aria-haspopup="dialog"
                :aria-label="`Edit ${s.name}, ${FORMATS[s.format]}`"
                @click="open({ kind: 'form', season: s }, $event)"
              >
                Edit
              </button>
              <button
                class="mt-button mt-button--tertiary"
                type="button"
                aria-haspopup="dialog"
                :aria-label="`Delete ${s.name}, ${FORMATS[s.format]}`"
                @click="open({ kind: 'delete', season: s }, $event)"
              >
                Delete
              </button>
            </span>
          </li>
        </ul>
      </section>
      <section v-if="timeZone" class="tm-section" aria-labelledby="seasons-timezone">
        <h2 id="seasons-timezone">Timezone</h2>
        <p>{{ formatTimeZone(timeZone) }}</p>
        <p class="mt-help">
          Seasons start and end at midnight in this timezone, for everyone on the team.
        </p>
        <button
          v-if="canManage"
          class="mt-button mt-button--secondary sp-zone-button"
          type="button"
          aria-haspopup="dialog"
          @click="open({ kind: 'zone' }, $event)"
        >
          Change timezone
        </button>
      </section>
    </template>

    <SeasonSheet
      v-if="dialog?.kind === 'form'"
      :key="dialog.season?.version ?? 'new'"
      ref="sheet"
      :seasons="seasons"
      :season="dialog.season"
      @close="close"
      @saved="onSaved($event, dialog.season ? 'saved' : 'added')"
      @reload="dialog = { kind: 'form', season: $event }"
    />
    <DeleteSeason
      v-else-if="dialog?.kind === 'delete'"
      :seasons="seasons"
      :season="dialog.season"
      @close="close"
      @deleted="onDeleted"
    />
    <TimeZoneSheet
      v-else-if="dialog?.kind === 'zone' && timeZone"
      :seasons="seasons"
      :current="timeZone"
      @close="close"
      @changed="onTimeZoneChanged"
    />
  </div>
</template>

<style scoped src="./team-page.css"></style>
<style scoped>
.sp-zone-button {
  align-self: flex-start;
}
</style>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router'
import { FORMATS, formatSchema } from '../../shared/contracts/common'
import type { Season } from '../../shared/contracts/seasons'
import AlertBox from '../components/AlertBox.vue'
import SeasonSheet from '../components/seasons/SeasonSheet.vue'
import { useSeasons } from '../composables/useSeasons'
import { useSession } from '../composables/useSession'
import { formatDay, formatDays, formatTimeZone } from '../lib/seasonDates'

const { bootstrap } = useSession()
const isAdmin = computed(() => bootstrap.value?.capabilities.canManageMembers ?? false)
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
const sheetOpen = ref(false)
const sheet = ref<InstanceType<typeof SeasonSheet> | null>(null)
const notice = ref<{ title: string; text: string } | null>(null)
function openSheet() {
  notice.value = null
  sheetOpen.value = true
}
async function closeSheet() {
  sheetOpen.value = false
  await nextTick()
  // The first season swaps this button behind the open sheet; Safari won't focus it before layout.
  newButton.value?.getBoundingClientRect()
  newButton.value?.focus()
}
function onAdded(season: Season) {
  const { name, format, startsOn, endsOn, lastDay } = season
  const next = inFormat(format)
    .filter((s) => s.startsOn > startsOn)
    .at(-1)
  notice.value = {
    title: `${name} added`,
    text: !lastDay
      ? `It runs from ${formatDay(startsOn)}, with no last day.`
      : `It runs ${formatDays(startsOn, lastDay)}${!endsOn && next ? `, until ${next.name} starts` : ''}.`,
  }
  void closeSheet()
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
        v-if="isAdmin && groups.length"
        ref="newButton"
        class="mt-button mt-button--primary"
        type="button"
        aria-haspopup="dialog"
        @click="openSheet"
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
            isAdmin
              ? 'Add one to see results for just those dates.'
              : 'Admins can add them. Until then, results count every match.'
          }}
        </p>
      </div>
      <button
        v-if="isAdmin"
        ref="newButton"
        class="mt-button mt-button--primary mt-button--block"
        type="button"
        aria-haspopup="dialog"
        @click="openSheet"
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
        {{ isAdmin ? '' : 'Only admins can add or change seasons.' }}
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
            >
          </li>
        </ul>
      </section>
      <section v-if="timeZone" class="tm-section" aria-labelledby="seasons-timezone">
        <h2 id="seasons-timezone">Timezone</h2>
        <p>{{ formatTimeZone(timeZone) }}</p>
        <p class="mt-help">
          Seasons start and end at midnight in this timezone, for everyone on the team.
        </p>
      </section>
    </template>

    <SeasonSheet
      v-if="sheetOpen"
      ref="sheet"
      :seasons="seasons"
      @close="closeSheet"
      @added="onAdded"
    />
  </div>
</template>

<style scoped src="./team-page.css"></style>

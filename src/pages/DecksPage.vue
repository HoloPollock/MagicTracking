<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue'
import {
  onBeforeRouteLeave,
  onBeforeRouteUpdate,
  useRoute,
  useRouter,
  type RouteLocationNormalized,
} from 'vue-router'
import { FORMATS } from '../../shared/contracts/common'
import type { Deck, TeamDeck } from '../../shared/contracts/decks'
import DeckSheet, { type SheetOutcome } from '../components/decks/DeckSheet.vue'
import { useDecks } from '../composables/useDecks'
import { useSession } from '../composables/useSession'
import { matchCount } from '../lib/results'
import { errorText } from '../lib/errorText'

const { bootstrap } = useSession()
const decks = useDecks(() => bootstrap.value?.viewer.membershipId ?? '')
onMounted(decks.load)

// Search appears once there are more than 10 decks in total (mockup 30). It covers active decks.
const total = computed(() => decks.own.value.length + decks.team.value.length)
const query = ref('')
const q = computed(() => query.value.trim().toLowerCase())
const matches = (d: TeamDeck) =>
  !q.value ||
  [d.name, d.archetype.displayName, d.owner.displayName].some((t) =>
    t.toLowerCase().includes(q.value),
  )
const own = computed(() => decks.own.value.filter(matches))
const team = computed(() => decks.team.value.filter(matches))
const archived = computed(() => decks.ownArchived.value)

const usage = (d: TeamDeck) => (d.matchCount ? matchCount(d.matchCount) : 'No matches yet')

const archivedOpen = ref(false)
const disclosure = ref<HTMLButtonElement | null>(null)
const ownHeading = ref<HTMLHeadingElement | null>(null)
const unarchiving = ref<string | null>(null)
const unarchiveError = ref('')
let unarchiveFailed = ''
async function unarchive(deck: Pick<Deck, 'id' | 'name' | 'version'>) {
  if (unarchiving.value) return
  unarchiving.value = deck.id
  unarchiveError.value = ''
  const res = await decks.setArchived(deck, false)
  unarchiving.value = null
  if (!res.ok) {
    unarchiveFailed = deck.id
    // Not `decks.stale`: an earlier refusal, for another deck, can still have it set.
    unarchiveError.value =
      res.error.code === 'stale_edit'
        ? `“${deck.name}” changed somewhere else. Reload the list, then try again.`
        : errorText(res.error)
    return
  }
  notice.value = null
  await nextTick()
  focusAfterUnarchive()
}
/** The row leaves the archived list: focus the disclosure, or the heading once the list is gone. */
const focusAfterUnarchive = () => (disclosure.value ?? ownHeading.value)?.focus()
// An unarchive can save without its answer arriving; the refreshed list then no longer has the deck.
watch(archived, async (list) => {
  if (!unarchiveError.value || list.some((d) => d.id === unarchiveFailed)) return
  unarchiveError.value = ''
  notice.value = null
  const focused = document.activeElement
  await nextTick()
  // Browsers move focus to the body when the busy Unarchive button is disabled.
  if (!focused?.isConnected || focused === document.body) focusAfterUnarchive()
})
async function reload() {
  unarchiveError.value = ''
  await decks.load()
}

// ---- The create/edit sheet lives in the URL (?new=1, ?edit=<id>), so Back closes it.
const route = useRoute()
const router = useRouter()
// Set from the URL, not derived from the list, so a refresh after a write (which can archive or
// delete the deck) doesn't unmount the open sheet before it reports back.
const sheet = shallowRef<{ deck: TeamDeck | null } | null>(null)
type Notice = { title: string; text: string; logLink?: boolean; undo?: Deck }
const notice = ref<Notice | null>(null)
function syncSheet() {
  const id = route.query.edit
  const deck = typeof id === 'string' ? decks.own.value.find((d) => d.id === id) : undefined
  if (decks.status.value !== 'ready') sheet.value = null
  else if (route.query.new === '1') sheet.value = { deck: null }
  else if (deck) sheet.value = { deck }
  else {
    sheet.value = null
    if (typeof id !== 'string') return
    // An old link, or a deck archived or deleted somewhere else: say so and drop it from the URL.
    notice.value = {
      title: "That deck can't be edited",
      text: 'It was archived or deleted, or it belongs to a teammate.',
    }
    void closeSheet(true)
  }
}
watch([() => route.query.new, () => route.query.edit, decks.status], syncSheet, {
  immediate: true,
})
function reloadSheet() {
  syncSheet()
  sheetVersion.value++
}
const ownDecks = computed(() => [...decks.own.value, ...decks.ownArchived.value])
/** Bumped by "Reload latest version", so the sheet starts again from the server's copy. */
const sheetVersion = ref(0)
const newDeckLink = ref<{ $el: HTMLElement } | null>(null)
async function keepFocusOnNewDeck() {
  if (!newDeckLink.value || document.activeElement !== newDeckLink.value.$el) return
  await nextTick()
  newDeckLink.value?.$el.focus()
}
watch(() => decks.own.value.length > 0, keepFocusOnNewDeck)

/** Back, or a link elsewhere, with unsaved changes asks first, as Close does (mockup 121). */
const sheetRef = ref<InstanceType<typeof DeckSheet> | null>(null)
let closing = false
function guardSheet(to: RouteLocationNormalized) {
  const same = to.path === route.path && to.query.new === route.query.new
  if (closing || !sheetRef.value?.dirty || (same && to.query.edit === route.query.edit)) return
  void sheetRef.value.requestClose()
  return false
}
onBeforeRouteUpdate(guardSheet)
onBeforeRouteLeave(guardSheet)

/** Closing returns focus to what opened the sheet: its row, or New deck. */
async function closeSheet(focusHeading = false) {
  const id = sheet.value?.deck?.id
  closing = true
  await router.replace({ query: {} })
  closing = false
  await nextTick()
  const row = id ? document.querySelector<HTMLElement>(`[data-deck-id="${id}"]`) : null
  // The first deck swaps this link behind the open sheet; Safari won't focus it before layout.
  newDeckLink.value?.$el.getBoundingClientRect()
  ;((focusHeading ? null : (row ?? newDeckLink.value?.$el)) ?? ownHeading.value)?.focus()
}

/** "Its 14 matches stay in results." The list's count, unless the deck gained matches since. */
function keptMatches() {
  const n = sheet.value?.deck?.matchCount ?? 0
  if (!n) return 'Its matches stay in results.'
  return `Its ${matchCount(n)} ${n === 1 ? 'stays' : 'stay'} in results.`
}

function onDone({ kind, deck }: SheetOutcome) {
  notice.value = {
    created: {
      title: `Deck created: ${deck.name}`,
      text: "It's ready to use.",
      logLink: true,
    },
    saved: { title: `Changes saved: ${deck.name}`, text: '' },
    archived: {
      title: `${deck.name} archived`,
      text: deck.hasMatches
        ? `It won't show when you log a match. ${keptMatches()}`
        : "It won't show when you log a match.",
      undo: deck,
    },
    deleted: { title: `${deck.name} deleted`, text: '' },
  }[kind]
  void closeSheet(kind === 'archived' || kind === 'deleted')
}

/** Try again keeps focus on itself and shows the skeleton below it while loading (mockup 121). */
const retrying = ref(false)
async function retry() {
  if (retrying.value) return
  retrying.value = true
  await decks.load()
  retrying.value = false
}
</script>

<template>
  <div class="dk-page">
    <div class="dk-head">
      <h1 class="mt-page-title">Decks</h1>
      <RouterLink
        v-if="decks.own.value.length"
        ref="newDeckLink"
        class="mt-button mt-button--primary"
        :to="{ query: { new: '1' } }"
      >
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 5v14M5 12h14" /></svg
        >New deck
      </RouterLink>
    </div>

    <div role="status">
      <div v-if="notice" class="mt-alert mt-alert--success">
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="m5 12 5 5 9-10" />
        </svg>
        <div class="mt-alert__body">
          <span class="mt-alert__title">{{ notice.title }}</span>
          <span v-if="notice.text"
            >{{ notice.text }}
            <RouterLink v-if="notice.logLink" :to="{ name: 'logger' }"
              >Log a match</RouterLink
            ></span
          >
        </div>
        <button
          v-if="notice.undo"
          class="mt-button mt-button--tertiary"
          type="button"
          :disabled="unarchiving !== null"
          @click="unarchive(notice.undo)"
        >
          Undo
        </button>
      </div>
    </div>

    <template v-if="decks.status.value === 'failed'">
      <div class="mt-alert mt-alert--danger" role="alert">
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7.5v5.5M12 16.5v.01" />
        </svg>
        <div class="mt-alert__body">
          <span class="mt-alert__title">Couldn't load your decks</span>
          <span>Check your connection, then try again.</span>
        </div>
      </div>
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
      v-if="decks.status.value === 'loading' || retrying"
      class="dk-cols"
      role="status"
      aria-busy="true"
      aria-label="Loading decks"
    >
      <div v-for="n in 2" :key="n" class="dk-section">
        <span class="mt-skeleton dk-skel-title"></span>
        <span v-for="r in 3" :key="r" class="mt-skeleton dk-skel-row"></span>
      </div>
    </div>

    <template v-else-if="decks.status.value === 'ready'">
      <div v-if="total > 10" class="mt-field">
        <div class="mt-input-wrap">
          <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="11" cy="11" r="6" />
            <path d="m20 20-4.5-4.5" />
          </svg>
          <input
            v-model="query"
            class="mt-input"
            type="search"
            aria-label="Search decks"
            placeholder="Search decks, archetypes, players"
          />
        </div>
        <p id="deck-search-status" class="mt-help" role="status">
          <template v-if="q"
            >{{ own.length + team.length }} of {{ total }} decks match “{{
              query.trim()
            }}”</template
          >
        </p>
      </div>

      <div class="dk-cols">
        <section class="dk-section" aria-labelledby="h-own">
          <h2 id="h-own" ref="ownHeading" tabindex="-1">
            My decks
            <span v-if="decks.own.value.length">· {{ q ? 'matching' : own.length }} active</span>
          </h2>
          <div v-if="unarchiveError" class="mt-alert mt-alert--danger" role="alert">
            <div class="mt-alert__body">
              <span class="mt-alert__title">Couldn't unarchive the deck</span>
              <span>{{ unarchiveError }}</span>
            </div>
            <button
              v-if="decks.stale.value"
              class="mt-button mt-button--tertiary"
              type="button"
              @click="reload"
            >
              Reload
            </button>
          </div>
          <template v-if="decks.own.value.length === 0">
            <div class="mt-hint">
              <p class="mt-hint__title">Add a deck to start logging</p>
              <p class="mt-help">
                A deck is a name, a format and an archetype. No card list needed.
              </p>
            </div>
            <RouterLink
              ref="newDeckLink"
              class="mt-button mt-button--primary mt-button--block"
              :to="{ query: { new: '1' } }"
            >
              <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 5v14M5 12h14" /></svg
              >New deck
            </RouterLink>
          </template>
          <p v-else-if="!own.length" class="mt-help">
            No decks match “{{ query.trim() }}”. Clear the search to see them all.
          </p>
          <ul v-else class="dk-list">
            <li v-for="d in own" :key="d.id">
              <RouterLink
                class="mt-deck-picker"
                :data-deck-id="d.id"
                :to="{ query: { edit: d.id } }"
              >
                <span class="mt-deck-picker__body">
                  <span class="mt-deck-picker__name">{{ d.name }}</span>{{ ' '
                  }}<span class="mt-deck-picker__meta"
                    ><span class="mt-badge">{{ FORMATS[d.format] }}</span>
                    {{ d.archetype.displayName }} · {{ usage(d) }}</span
                  >
                </span>
                <!-- The link's name is its text; the spaces keep apart words that only layout separates. -->{{
                  ' '
                }}<span class="mt-deck-picker__action">Edit</span>
              </RouterLink>
            </li>
          </ul>

          <template v-if="archived.length">
            <button
              ref="disclosure"
              class="mt-disclosure"
              type="button"
              :aria-expanded="archivedOpen"
              aria-controls="archived-decks"
              @click="archivedOpen = !archivedOpen"
            >
              <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
                <path :d="archivedOpen ? 'm6 15 6-6 6 6' : 'm6 9 6 6 6-6'" /></svg
              >Archived decks <span class="mt-help">({{ archived.length }})</span>
            </button>
            <div v-show="archivedOpen" id="archived-decks" class="dk-section dk-archived">
              <p class="mt-help">
                Archived decks don't show when you log a match. Their matches still count in
                results.
              </p>
              <ul class="dk-list">
                <li v-for="d in archived" :key="d.id" class="mt-deck-picker mt-deck-picker--static">
                  <span class="mt-deck-picker__body">
                    <span class="mt-deck-picker__name">{{ d.name }}</span>
                    <span class="mt-deck-picker__meta"
                      ><span class="mt-badge">{{ FORMATS[d.format] }}</span>
                      {{ d.archetype.displayName }} · {{ usage(d) }}</span
                    >
                  </span>
                  <button
                    class="mt-button mt-button--tertiary"
                    type="button"
                    :aria-label="`Unarchive ${d.name}`"
                    :disabled="unarchiving !== null"
                    :aria-busy="unarchiving === d.id || undefined"
                    @click="unarchive(d)"
                  >
                    Unarchive
                  </button>
                </li>
              </ul>
            </div>
          </template>
        </section>

        <section class="dk-section" aria-labelledby="h-team">
          <h2 id="h-team">
            Team decks <span>· {{ team.length }}</span>
          </h2>
          <p class="mt-help">Teammates' decks are read-only.</p>
          <p v-if="!decks.team.value.length" class="mt-help">
            No teammate decks yet. They appear here once teammates add decks.
          </p>
          <p v-else-if="!team.length" class="mt-help">No team decks match.</p>
          <ul v-else class="dk-list">
            <li v-for="d in team" :key="d.id" class="mt-deck-picker mt-deck-picker--static">
              <span class="mt-deck-picker__body">
                <span class="mt-deck-picker__name">{{ d.name }}</span>
                <span class="mt-deck-picker__meta"
                  ><span class="mt-badge">{{ FORMATS[d.format] }}</span>
                  {{ d.archetype.displayName }} · {{ d.owner.displayName }}
                  <span v-if="d.owner.formerMember" class="mt-badge">Former member</span></span
                >
              </span>
            </li>
          </ul>
        </section>
      </div>
    </template>

    <DeckSheet
      v-if="sheet"
      ref="sheetRef"
      :key="`${sheet.deck?.id ?? 'new'}-${sheetVersion}`"
      :deck="sheet.deck"
      :own-decks="ownDecks"
      :decks="decks"
      @close="closeSheet()"
      @done="onDone"
      @reload="reloadSheet"
    />
  </div>
</template>

<style scoped>
.dk-skel-title {
  width: 40%;
  height: var(--mt-space-6);
}
.dk-skel-row {
  width: 100%;
  height: var(--mt-control-height);
}
.dk-section h2:focus {
  outline: none;
}
.mt-field {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-2);
}
.mt-deck-picker {
  display: flex;
  align-items: center;
  gap: var(--mt-space-3);
  width: 100%;
  min-height: 60px;
  padding: var(--mt-space-2) var(--mt-space-3) var(--mt-space-2) var(--mt-space-4);
  background: var(--mt-color-surface);
  border: var(--mt-border-width) solid var(--mt-color-border-strong);
  border-radius: var(--mt-radius-md);
  text-align: left;
  cursor: pointer;
}
.mt-deck-picker__body {
  flex: 1;
  min-width: 0;
}
.mt-deck-picker__name {
  display: block;
  font-weight: var(--mt-weight-semibold);
  font-size: var(--mt-text-lg);
  line-height: var(--mt-leading-tight);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mt-deck-picker__meta {
  display: flex;
  gap: var(--mt-space-2);
  align-items: center;
  margin-top: var(--mt-space-1);
  font-size: var(--mt-text-sm);
  overflow-wrap: anywhere;
  color: var(--mt-color-text-muted);
}
.mt-deck-picker__action {
  font-size: var(--mt-text-sm);
  font-weight: var(--mt-weight-semibold);
  color: var(--mt-color-accent-text);
}
.dk-page {
  max-width: var(--mt-content-wide);
  margin: 0 auto;
  padding: var(--mt-space-4) var(--mt-space-4) var(--mt-space-10);
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-5);
}
.dk-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--mt-space-3);
}
.dk-cols {
  display: grid;
  /* Not auto, which grows to fit the longest deck name instead of cutting it off. */
  grid-template-columns: minmax(0, 1fr);
  gap: var(--mt-space-6);
}
@media (min-width: 960px) {
  .dk-page {
    padding: var(--mt-space-6);
  }
  .dk-cols {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
  }
}
.dk-section {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-2);
}
.dk-section > .mt-hint {
  margin-bottom: var(--mt-space-3);
}
/* The mockup resets heading and paragraph margins; the app's base.css doesn't, so the section
   gap is the only spacing here. */
.dk-page :is(h1, h2, p) {
  margin: 0;
}
/* These repeat the search, which may have no space to wrap at. */
.dk-page p {
  overflow-wrap: anywhere;
}
.dk-section h2 {
  font-size: var(--mt-text-lg);
  line-height: var(--mt-leading-tight);
}
.dk-section h2 span {
  font-weight: var(--mt-weight-regular);
  color: var(--mt-color-text-muted);
  font-size: var(--mt-text-sm);
}
.dk-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-2);
}
a.mt-deck-picker {
  color: inherit;
  text-decoration: none;
}
.mt-deck-picker--static {
  border-color: var(--mt-color-border);
  cursor: default;
}
.mt-deck-picker__meta {
  flex-wrap: wrap;
}
.dk-archived .mt-deck-picker {
  background: var(--mt-color-surface-sunken);
}
</style>

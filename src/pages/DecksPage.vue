<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { FORMATS } from '../../shared/contracts/common'
import type { TeamDeck } from '../../shared/contracts/decks'
import { useDecks } from '../composables/useDecks'
import { useSession } from '../composables/useSession'

const { bootstrap } = useSession()
const decks = useDecks(() => bootstrap.value?.viewer.membershipId ?? '')
onMounted(decks.load)

// Search appears once there are more than 10 decks in total (mockup 30).
const total = computed(
  () => decks.own.value.length + decks.ownArchived.value.length + decks.team.value.length,
)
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

// shortcut: the list contract has `hasMatches`, not a count, so "N matches" waits for one (#70).
const usage = (d: TeamDeck) => (d.hasMatches ? 'Has matches' : 'No matches yet')

const archivedOpen = ref(false)
const disclosure = ref<HTMLButtonElement | null>(null)
async function unarchive(deck: TeamDeck) {
  const res = await decks.setArchived(deck, false)
  // The row leaves the archived list, so keep focus on the disclosure instead of losing it.
  if (res.ok) {
    await nextTick()
    disclosure.value?.focus()
  }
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
        v-if="decks.status.value === 'ready'"
        class="mt-button mt-button--primary"
        :to="{ query: { new: '1' } }"
      >
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 5v14M5 12h14" /></svg
        >New deck
      </RouterLink>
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
        <span class="mt-skeleton" style="width: 40%; height: 22px"></span>
        <span v-for="r in 3" :key="r" class="mt-skeleton" style="width: 100%; height: 60px"></span>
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
        <p v-if="q" class="mt-help" role="status">
          {{ own.length + team.length }} of {{ total }} decks match “{{ query.trim() }}”
        </p>
      </div>

      <div class="dk-cols">
        <section class="dk-section" aria-labelledby="h-own">
          <h3 id="h-own">
            My decks
            <span v-if="decks.own.value.length">· {{ q ? 'matching' : own.length }} active</span>
          </h3>
          <template v-if="decks.own.value.length === 0">
            <div class="mt-alert mt-alert--info">
              <div class="mt-alert__body">
                <span class="mt-alert__title">Add a deck to start logging</span>
                <span>A deck is a name, a format and an archetype. No card list needed.</span>
              </div>
            </div>
            <RouterLink
              class="mt-button mt-button--primary mt-button--block"
              :to="{ query: { new: '1' } }"
            >
              <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 5v14M5 12h14" /></svg
              >New deck
            </RouterLink>
          </template>
          <ul v-else class="dk-list">
            <li v-for="d in own" :key="d.id">
              <RouterLink
                class="mt-deck-picker"
                :to="{ query: { edit: d.id } }"
                :aria-label="`Edit ${d.name}`"
              >
                <span class="mt-deck-picker__body">
                  <span class="mt-deck-picker__name">{{ d.name }}</span>
                  <span class="mt-deck-picker__meta"
                    ><span class="mt-badge">{{ FORMATS[d.format] }}</span>
                    {{ d.archetype.displayName }} · {{ usage(d) }}</span
                  >
                </span>
                <span class="mt-deck-picker__action" aria-hidden="true">Edit</span>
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
                Archived decks are hidden from the logger. Their matches still count in results.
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
          <h3 id="h-team">
            Team decks <span>· {{ team.length }}</span>
          </h3>
          <p class="mt-help">Teammates' decks are read-only.</p>
          <ul class="dk-list">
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
  </div>
</template>

<style scoped>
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
  color: var(--mt-color-text-muted);
}
.mt-deck-picker__action {
  font-size: var(--mt-text-sm);
  font-weight: var(--mt-weight-semibold);
  color: var(--mt-color-accent-text);
}
.mt-disclosure {
  display: inline-flex;
  align-items: center;
  gap: var(--mt-space-2);
  min-height: var(--mt-touch-min);
  padding: 0 var(--mt-space-1);
  border: 0;
  background: transparent;
  color: var(--mt-color-accent-text);
  font-weight: var(--mt-weight-semibold);
  cursor: pointer;
}
.mt-disclosure .mt-help {
  font-weight: var(--mt-weight-regular);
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
.dk-section h3 {
  font-size: var(--mt-text-lg);
  line-height: var(--mt-leading-tight);
}
.dk-section h3 span {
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

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { FORMATS, PLATFORMS, PLAY_CONTEXTS, PLAY_DRAW } from '../../shared/contracts/common'
import type { ListedMatch } from '../../shared/contracts/matches'
import MatchEditForm from '../components/match/MatchEditForm.vue'
import { useDialog } from '../composables/useDialog'
import { useFlag } from '../composables/useFlag'
import { useMatch } from '../composables/useMatch'
import { useTeammates } from '../composables/useTeam'
import { RESULT_ICONS, RESULT_TONES, RESULT_WORDS, scoreGames } from '../lib/results'
import { errorText } from '../lib/errorText'

const route = useRoute()
const router = useRouter()
const { match, status, reload, remove } = useMatch(() => String(route.params.id))
// Only a match against a teammate needs the roster: it says whether they have left the team.
const roster = useTeammates()
const detailsOn = useFlag('matchDetails')
watch(
  () => match.value?.opponentMember,
  (teammate) => teammate && void roster.load(),
)

/** Back goes to this team's results page the user came from, filters included, or plain results. */
const back = router.options.history.state.back
const plainResults = router.resolve({ name: 'results' }).fullPath
const resultsPath =
  typeof back === 'string' && (back === plainResults || back.startsWith(`${plainResults}?`))
    ? back
    : plainResults

// Times in the viewer's locale and time zone (mockup 71).
const full = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const short = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
})

const opponentName = (m: ListedMatch) =>
  m.opponent.kind === 'known' ? m.opponent.archetype.displayName : 'Unknown archetype'
/** "Win 2–1 vs Izzet Phoenix": names the match in the delete dialog and the notice after it. */
const describe = (m: ListedMatch) => {
  const score = m.mode === 'games' ? scoreGames(m.games)?.text : undefined
  return `${RESULT_WORDS[m.outcome]}${score ? ` ${score}` : ''} vs ${opponentName(m)}`
}

const view = computed(() => {
  const m = match.value
  if (!m) return null
  return {
    m,
    score: m.mode === 'games' ? (scoreGames(m.games)?.text ?? '') : '',
    tone: RESULT_TONES[m.outcome],
    logged: full.format(new Date(m.loggedAt)),
    loggedShort: short.format(new Date(m.loggedAt)),
    // Every edit bumps the version, so version 1 was never edited.
    edited: m.version > 1 ? short.format(new Date(m.updatedAt)) : null,
  }
})

// ---- Edit mode (mockup 71): opening focuses its heading; leaving returns focus to Edit match.
const editing = ref(false)
const savedNotice = ref(false)
const editButton = ref<HTMLButtonElement | null>(null)
watch(
  () => route.params.id,
  () => {
    editing.value = false
    editOnLoad = false
    savedNotice.value = false
  },
)
function startEdit() {
  savedNotice.value = false
  editing.value = true
}
let editOnLoad = route.query.edit === '1'
if (editOnLoad) void router.replace({ query: { ...route.query, edit: undefined } })
watch(match, (m) => {
  if (!m) return
  if (editOnLoad && m.isOwn) startEdit()
  editOnLoad = false
})
async function endEdit() {
  editing.value = false
  await nextTick()
  editButton.value?.focus()
}
async function onSaved(saved: ListedMatch) {
  match.value = saved // the server's refreshed record, new version included
  await endEdit()
  // After the details (and their empty live region) are back, so the notice is announced.
  savedNotice.value = true
}
async function reloadLatest() {
  editing.value = false
  await reload()
  await nextTick()
  // Not found has no Edit button: start keyboard users at the top of the page instead.
  if (editButton.value) editButton.value.focus()
  else document.getElementById('main')?.focus()
}

// ---- Delete: an alertdialog whose first focus is Cancel; it stays open on failure.
const deleteDialog = ref<HTMLDialogElement | null>(null)
const deleteCancel = ref<HTMLButtonElement | null>(null)
const deleting = ref(false)
const deleteError = ref('')
const {
  open: openDelete,
  close: closeDelete,
  on: deleteEvents,
} = useDialog(deleteDialog, { first: () => deleteCancel.value, saving: () => deleting.value })
function askDelete(event: Event) {
  savedNotice.value = false
  deleteError.value = ''
  void openDelete(event)
}
async function confirmDelete() {
  const m = match.value
  if (deleting.value || !m) return
  deleting.value = true
  deleteError.value = ''
  const res = await remove(`${describe(m)} was removed from your results.`)
  deleting.value = false
  if (!res.ok && res.error.status === 404) {
    // Already deleted somewhere else: show Not found rather than an error in the dialog.
    if (deleteDialog.value) closeDelete() // gone if Back left the page: leave the next one's focus
    return reload()
  }
  if (!res.ok) {
    deleteError.value = errorText(res.error)
    return
  }
  closeDelete()
  // Results mounts afresh, so its report and recent matches refetch.
  await router.replace(resultsPath)
  // The Delete button is gone: start keyboard users at the top of Results, by the notice.
  await nextTick()
  document.getElementById('main')?.focus()
}
</script>

<template>
  <div v-if="editing && view" class="mx-page">
    <MatchEditForm
      :match="view.m"
      :logged="view.logged"
      :roster="roster"
      @saved="onSaved"
      @close="endEdit"
      @reload="reloadLatest"
    />
  </div>
  <div v-else class="mx-page">
    <RouterLink class="mt-button mt-button--tertiary mx-back" :to="resultsPath">
      <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" /></svg
      >Back to results
    </RouterLink>

    <div
      v-if="status === 'loading'"
      class="mx-stack"
      role="status"
      aria-busy="true"
      aria-label="Loading match"
    >
      <span class="mt-skeleton mx-skel-title"></span>
      <span class="mt-skeleton mx-skel-card"></span>
      <span class="mt-skeleton mx-skel-action"></span>
    </div>

    <template v-else-if="status === 'not_found'">
      <h1 class="mt-page-title">Match not found</h1>
      <p>It may have been deleted, or it isn't one of your team's matches.</p>
      <RouterLink class="mt-button mt-button--primary mt-button--block" :to="resultsPath"
        >Go to results</RouterLink
      >
    </template>

    <template v-else-if="status === 'failed'">
      <h1 class="mt-page-title">Match details</h1>
      <div class="mt-alert mt-alert--danger" role="alert">
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7.5v5.5M12 16.5v.01" />
        </svg>
        <div class="mt-alert__body">
          <span class="mt-alert__title">Couldn't load this match</span>
          <span>Check your connection, then try again.</span>
        </div>
      </div>
      <button class="mt-button mt-button--primary mt-button--block" type="button" @click="reload">
        Try again
      </button>
    </template>

    <template v-else-if="view">
      <!-- Always present, so "Changes saved" is announced when it appears. -->
      <div class="mt-live" role="status">
        <div v-if="savedNotice" class="mt-alert mt-alert--success">
          <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 12.5 9.5 18 20 6.5" />
          </svg>
          <div class="mt-alert__body">
            <span class="mt-alert__title">Changes saved</span
            ><span>Your results and the team's are updated.</span>
          </div>
        </div>
      </div>
      <div class="mt-score">
        <h1 class="mt-page-title">Match details</h1>
        <span
          ><span v-if="view.score" class="mt-score__value">{{ view.score }}</span
          ><span class="mt-score__outcome" :class="`mt-outcome--${view.tone}`">
            {{ RESULT_WORDS[view.m.outcome] }}</span
          ></span
        >
      </div>

      <section class="mx-card" aria-label="Match details">
        <dl class="mx-dl">
          <dt>Logged by</dt>
          <dd>{{ view.m.isOwn ? 'You' : view.m.reporter.displayName }}</dd>
          <dt>Deck</dt>
          <dd>
            {{ view.m.deck.name }} <span class="mt-badge">{{ FORMATS[view.m.format] }}</span>
          </dd>
          <dt>Own archetype</dt>
          <dd>{{ view.m.ownArchetype.displayName }} <span class="mt-help">(as logged)</span></dd>
          <dt>Opponent</dt>
          <dd>
            <template v-if="view.m.opponent.kind === 'known'">{{
              view.m.opponent.archetype.displayName
            }}</template>
            <template v-else><span class="mt-badge">Unknown</span> Unknown archetype</template>
          </dd>
          <template v-if="view.m.opponentMember">
            <dt>Teammate opponent</dt>
            <dd>
              {{ view.m.opponentMember.displayName }}
              <span v-if="roster.isFormer(view.m.opponentMember.membershipId)" class="mt-badge"
                >Former member</span
              >{{ ' ' }}<span class="mt-help">(left out of team results by default)</span>
            </dd>
          </template>
          <template v-if="view.m.mode === 'games'">
            <dt>Games</dt>
            <dd>
              <ol class="mt-sequence" aria-label="Games in order">
                <li
                  v-for="(g, i) in view.m.games"
                  :key="i"
                  class="mt-game"
                  :class="`mt-game--${RESULT_TONES[g]}`"
                >
                  <span class="mt-sr-only">Game {{ i + 1 }}: {{ RESULT_WORDS[g] }}</span
                  ><small aria-hidden="true">G{{ i + 1 }}</small
                  ><span class="mt-game__value" aria-hidden="true"
                    >{{ g
                    }}<svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
                      <path :d="RESULT_ICONS[g]" /></svg
                  ></span>
                </li>
              </ol>
            </dd>
          </template>
          <template v-else>
            <dt>Result</dt>
            <dd>
              <span class="mx-outcome" :class="`mt-outcome--${view.tone}`"
                >{{ view.m.outcome }} · {{ RESULT_WORDS[view.m.outcome] }}</span
              >{{ ' ' }}<span class="mt-help">(match only, no game results)</span>
            </dd>
          </template>
          <template v-if="detailsOn">
            <template v-if="view.m.playDraw">
              <dt>Play or draw</dt>
              <dd>{{ PLAY_DRAW[view.m.playDraw] }} in game 1</dd>
            </template>
            <template v-if="view.m.platform">
              <dt>Platform</dt>
              <dd>{{ PLATFORMS[view.m.platform] }}</dd>
            </template>
            <template v-if="view.m.playContext">
              <dt>Play context</dt>
              <dd>{{ PLAY_CONTEXTS[view.m.playContext] }}</dd>
            </template>
          </template>
          <dt>Note</dt>
          <dd>
            <template v-if="view.m.note">{{ view.m.note }}</template>
            <span v-else class="mt-help">No note</span>
          </dd>
          <dt>Logged</dt>
          <dd>
            <time :datetime="view.m.loggedAt">{{ view.logged }}</time>
            <template v-if="view.edited">
              · Edited <time :datetime="view.m.updatedAt">{{ view.edited }}</time></template
            >
          </dd>
        </dl>
      </section>

      <!-- Hidden, not disabled, for anyone but the reporter, admins included (PRODUCT_DESIGN §4). -->
      <template v-if="view.m.isOwn">
        <div class="mx-actions">
          <button
            ref="editButton"
            class="mt-button mt-button--primary"
            type="button"
            @click="startEdit"
          >
            Edit match
          </button>
          <button class="mt-button mt-button--danger" type="button" @click="askDelete">
            <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
              <path :d="RESULT_ICONS.L" /></svg
            >Delete match
          </button>
        </div>
        <dialog
          ref="deleteDialog"
          class="mt-sheet"
          role="alertdialog"
          aria-labelledby="match-delete-title"
          aria-describedby="match-delete-desc"
          v-on="deleteEvents"
        >
          <div class="mt-sheet__header">
            <h2 id="match-delete-title" class="mt-sheet__title">Delete this match?</h2>
          </div>
          <div class="mx-stack mx-sheet__body">
            <div v-if="deleteError" class="mt-alert mt-alert--danger" role="alert">
              <div class="mt-alert__body">
                <span class="mt-alert__title">Couldn't delete the match</span>
                <span>{{ deleteError }}</span>
              </div>
            </div>
            <p id="match-delete-desc">
              {{ describe(view.m) }}, logged {{ view.loggedShort }}. It will be removed from your
              results and the team's. You can't undo this.
            </p>
            <button
              class="mt-button mt-button--danger mt-button--block"
              type="button"
              :aria-busy="deleting || undefined"
              @click="confirmDelete"
            >
              <span v-if="deleting" class="mt-spinner" aria-hidden="true"></span
              ><svg v-else class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
                <path :d="RESULT_ICONS.L" /></svg
              >{{ deleting ? 'Deleting…' : 'Delete match' }}
            </button>
            <button
              ref="deleteCancel"
              class="mt-button mt-button--secondary mt-button--block"
              type="button"
              :aria-disabled="deleting || undefined"
              @click="closeDelete"
            >
              Cancel
            </button>
          </div>
        </dialog>
      </template>
      <div v-else class="mt-alert mt-alert--info">
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="5" y="11" width="14" height="9" rx="2" />
          <path d="M8 11V8a4 4 0 0 1 8 0v3" />
        </svg>
        <div class="mt-alert__body">
          <span class="mt-alert__title"
            >Logged by {{ view.m.reporter.displayName }} (read-only)</span
          ><span>Only {{ view.m.reporter.displayName }} can edit or delete this match.</span>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.mx-page {
  max-width: var(--mt-content-narrow);
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-5);
}
.mx-page :is(h1, h2, p) {
  margin: 0;
}
.mx-stack {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-3);
}
.mx-skel-title {
  width: 50%;
  height: 28px;
}
.mx-skel-card {
  width: 100%;
  height: 300px;
}
.mx-skel-action {
  width: 100%;
  height: 48px;
}
.mx-dl {
  display: grid;
  grid-template-columns: minmax(96px, max-content) 1fr;
  gap: var(--mt-space-3) var(--mt-space-4);
  margin: 0;
}
.mx-dl dt {
  font-size: var(--mt-text-sm);
  font-weight: var(--mt-weight-semibold);
  color: var(--mt-color-text-muted);
}
.mx-dl dd {
  margin: 0;
  overflow-wrap: anywhere;
}
.mx-outcome {
  font-weight: var(--mt-weight-semibold);
}
.mx-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--mt-space-3);
}
.mx-actions .mt-button {
  flex: 1 1 220px;
}
.mx-back {
  align-self: flex-start;
  padding-left: 0;
}
/* Mockup 71: the 560px column keeps a 16px inset on desktop, where main's padding is outside it. */
@media (min-width: 960px) {
  .mx-page {
    padding: 0 var(--mt-space-4);
  }
}
.mx-sheet__body {
  padding: var(--mt-space-4);
}
/* The shared sheet (src/assets/sheet.css); this one's header has no close button. */
.mt-sheet__header {
  justify-content: normal;
  padding: var(--mt-space-2) var(--mt-space-4);
}
</style>

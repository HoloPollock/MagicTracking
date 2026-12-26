<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  isNavigationFailure,
  NavigationFailureType,
  onBeforeRouteLeave,
  onBeforeRouteUpdate,
  useRoute,
  useRouter,
  type RouteLocationNormalized,
} from 'vue-router'
import { FORMATS } from '../../shared/contracts/common'
import type { Deck } from '../../shared/contracts/decks'
import type { Match } from '../../shared/contracts/matches'
import GameEditor from '../components/logger/GameEditor.vue'
import DeckPicker from '../components/logger/DeckPicker.vue'
import MatchDetailsField from '../components/logger/MatchDetailsField.vue'
import NoteField from '../components/logger/NoteField.vue'
import OpponentPicker from '../components/logger/OpponentPicker.vue'
import TeammatePicker from '../components/logger/TeammatePicker.vue'
import { useDialog } from '../composables/useDialog'
import { useFlag } from '../composables/useFlag'
import { useMatchDraft } from '../composables/useMatchDraft'
import { useDraftErrors, useOpponentCatalog } from '../composables/useMatchForm'
import { seedCatalog } from '../composables/useArchetypes'
import { readLastDetails, rememberDetails } from '../composables/useLastDetails'
import { initialDeck, rememberDeck } from '../composables/useRememberedDeck'
import { loadTeams, TEAM_LIST, useSession } from '../composables/useSession'
import { askBeforeSignOut } from '../composables/useSignOut'
import { useTeammates } from '../composables/useTeam'
import { leftTeam, newTeam, welcomeTeam } from '../composables/useWelcome'
import { focusMainIfLost } from '../lib/focus'
import { detailLabels, RESULT_WORDS, scoreGames } from '../lib/results'

const { bootstrap } = useSession()
const draft = useMatchDraft()
const opponentPicker = ref<InstanceType<typeof OpponentPicker> | null>(null)
const root = ref<HTMLFormElement | null>(null)

const decks = computed(() => bootstrap.value?.decks.filter((d) => d.archivedAt === null) ?? [])
const start = bootstrap.value ? initialDeck(bootstrap.value) : null
const unavailable = ref(start?.reason === 'unavailable')
if (start?.deck) draft.selectDeck(start.deck)
/** The draft owns the choice; the page only looks the full deck up for display. */
const selectedDeck = computed(() => decks.value.find((d) => d.id === draft.deck.value?.id) ?? null)

// The chosen deck's format catalog: the bootstrap's when it has it, else loaded once per visit.
for (const format of new Set(bootstrap.value?.archetypes.map((a) => a.format))) {
  seedCatalog(
    format,
    bootstrap.value!.archetypes.filter((a) => a.format === format),
  )
}
const opponents = useOpponentCatalog(() => selectedDeck.value?.format, draft)
const { catalog, listLoaded, problem: opponentProblem, creating } = opponents

function chooseDeck(deck: Deck) {
  if (draft.pending.value) return // the draft ignores edits while saving; so does the preference
  unavailable.value = false
  draft.selectDeck(deck)
  if (bootstrap.value) rememberDeck(bootstrap.value, deck.id)
}

const {
  deckError,
  opponentError,
  resultError,
  noteError,
  teammateError,
  detailErrors,
  detailsRefused,
  summary,
  failedText,
  focusFirstInvalid,
} = useDraftErrors(draft)
const roster = useTeammates()

const saveAttempted = ref(false)
const noteOpen = ref(false)
const detailsOn = useFlag('matchDetails')
const detailsOpen = ref(false)
const member = bootstrap.value?.viewer.membershipId ?? ''
const last = detailsOn.value ? readLastDetails(member) : null
if (last) draft.carryDetails(last)
const teamList = inject(TEAM_LIST, null)
const saved = ref<{ match: Match; deck: Deck; title: string } | null>(null)
// The "Saved" message belongs to the last match; the next entry's first edit retires it. The
// welcome after joining stays until they start logging (mockup 17).
watch(
  () => draft.isEmpty.value,
  (empty) => {
    if (empty) return
    saved.value = null
    welcomeTeam.value = null
  },
)

function savedTitle(match: Match, team: string | undefined) {
  const word = RESULT_WORDS[match.outcome]
  const scored = match.mode === 'games' ? scoreGames(match.games) : null
  const score = scored ? ` ${scored.text}` : ''
  const vs =
    match.opponent.kind === 'known' ? match.opponent.archetype.displayName : 'Unknown archetype'
  const manyTeams = (teamList?.value?.teams.length ?? 0) > 1
  const to = manyTeams ? ` to ${team}` : ''
  return `Saved${to}: ${word}${score} vs ${vs}`
}

/** What the alert's second line adds after the deck and format. */
const savedExtras = computed(() => {
  if (!saved.value) return []
  const { opponentMember, ...match } = saved.value.match
  const teammate = opponentMember ? [`against teammate ${opponentMember.displayName}`] : []
  return [...teammate, ...detailLabels(match)]
})

const focus = (selector: string) => root.value?.querySelector<HTMLElement>(selector)?.focus()

async function onSubmit() {
  saveAttempted.value = true
  saved.value = null
  const deck = selectedDeck.value
  const team = bootstrap.value?.team.name
  const match = await draft.save()
  await nextTick()
  if (match && deck) {
    saved.value = { match, deck, title: savedTitle(match, team) }
    newTeam.value = null // the first match is logged
    saveAttempted.value = false
    noteOpen.value = false
    detailsOpen.value = false
    if (detailsOn.value) draft.carryDetails(rememberDetails(member, match))
    await nextTick()
    opponentPicker.value?.focus() // the next entry starts at the opponent (mockup 31)
  } else if (summary.value || teammateError.value || detailsRefused.value) {
    if (detailsRefused.value) detailsOpen.value = true
    if (noteError.value) noteOpen.value = true
    await nextTick()
    focusFirstInvalid(root.value, () => opponentPicker.value?.focus())
  } else if (draft.failed.value) {
    focus('button[type="submit"]') // the fields were inert while saving, so focus fell out
  }
}

// ---- Another team with a started match: a sheet whose first focus is Keep logging (mockup 441).
const discardDialog = ref<HTMLDialogElement | null>(null)
const keepButton = ref<HTMLButtonElement | null>(null)
/** The team being switched to, once the teams list names it. */
const switchTo = ref<string | null>(null)
/** Rendered only while asking, so no hidden dialog sits in the page. */
const asking = ref(false)
let answerDiscard: ((discard: boolean) => void) | null = null
/** Counts page changes, so a late teams list or a finished save acts only for the latest one. */
let changes = 0

const {
  open: openDiscard,
  close: keepLogging,
  on: discardEvents,
} = useDialog(discardDialog, {
  first: () => keepButton.value,
  onClose: () => settleDiscard(false),
})
function settleDiscard(discard: boolean) {
  asking.value = false
  answerDiscard?.(discard)
  answerDiscard = null
}
function discardAndSwitch() {
  settleDiscard(true)
  keepLogging() // already answered, so this only closes the sheet
}
/** The router drops an unanswered page change when a newer one starts, so its question goes too. */
function dropQuestion() {
  changes++
  keepLogging()
}
async function askDiscard(teamId: string): Promise<boolean> {
  switchTo.value = null
  const change = changes
  loadTeams().then(
    (teams) => {
      if (change === changes && asking.value)
        switchTo.value = teams.find((t) => t.teamId === teamId)?.name ?? null
    },
    () => undefined, // the body still holds without the name
  )
  const answer = new Promise<boolean>((resolve) => (answerDiscard = resolve))
  asking.value = true
  await nextTick()
  focusMainIfLost()
  void openDiscard()
  return answer
}

/** Every way the team changes (switcher, back/forward, an edited URL) asks before discarding. */
async function onTeamChange(to: RouteLocationNormalized) {
  const change = changes
  // A save in flight decides first: wait until the draft itself has taken its answer.
  if (draft.pending.value) {
    await new Promise<void>((resolve) => {
      const stop = watch(draft.pending, (pending) => {
        if (pending) return
        stop()
        resolve()
      })
    })
  }
  if (change !== changes) return false
  return draft.isEmpty.value || askDiscard(String(to.params.teamId))
}
const otherTeam = (to: RouteLocationNormalized, from: RouteLocationNormalized) =>
  typeof to.params.teamId === 'string' && to.params.teamId !== from.params.teamId

onBeforeRouteUpdate((to, from) => {
  dropQuestion()
  return !otherTeam(to, from) || onTeamChange(to)
})

onBeforeUnmount(
  useRouter().afterEach((_to, _from, failure) => {
    if (isNavigationFailure(failure, NavigationFailureType.duplicated)) dropQuestion()
  }),
)

/** Leaving a non-empty draft asks first (FRONTEND_ARCHITECTURE §5). */
const LEAVE = 'Leave without saving this match?'
const mayLeave = () => draft.isEmpty.value || window.confirm(LEAVE)
askBeforeSignOut(mayLeave)
onBeforeRouteLeave((to, from) => {
  dropQuestion()
  if (otherTeam(to, from)) return onTeamChange(to)
  // A landing path only redirects into a team; the guard asks then, if it is another one.
  if (to.meta.landing || mayLeave()) return true
  focusMainIfLost()
  return false
})
const onUnload = (event: BeforeUnloadEvent) => {
  if (!draft.isEmpty.value) event.preventDefault()
}
onMounted(() => window.addEventListener('beforeunload', onUnload))

/** The team the viewer just created: its "is ready" alert and invite prompt (mockup 441 `new-team`). */
const route = useRoute()
const created = computed(() => {
  const team = newTeam.value
  return team && team.teamId === route.params.teamId ? team.name : null
})
const createdTitle = ref<HTMLElement | null>(null)
/** "You left {Team}" after leaving one, on the team the viewer landed in (mockup 441). */
const left = leftTeam.value
const leftTitle = ref<HTMLElement | null>(null)
onMounted(() => (createdTitle.value ?? leftTitle.value)?.focus())
// Like the save alert, they belong to this visit: leaving the logger retires them.
onBeforeUnmount(() => (newTeam.value = leftTeam.value = null))
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', onUnload)
  settleDiscard(false) // e.g. a sign-out redirect while the sheet is open
})
</script>

<template>
  <form
    ref="root"
    class="mt-logger"
    aria-labelledby="logger-title"
    novalidate
    @submit.prevent="onSubmit"
  >
    <div v-if="welcomeTeam" class="mt-alert mt-alert--success" role="status">
      <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 12.5 9.5 18 20 6.5" />
      </svg>
      <div class="mt-alert__body">
        <span class="mt-alert__title">Welcome to {{ welcomeTeam }}</span>
        <span>Add a deck, then log your first match.</span>
      </div>
    </div>
    <div v-if="created" class="mt-alert mt-alert--success" role="status">
      <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 12.5 9.5 18 20 6.5" />
      </svg>
      <div class="mt-alert__body">
        <span ref="createdTitle" class="mt-alert__title created-title" tabindex="-1"
          >{{ created }} is ready</span
        >
        <span>You're its admin. Add your deck, then invite the people you play with.</span>
      </div>
    </div>
    <div v-if="left" class="mt-alert mt-alert--info" role="status">
      <div class="mt-alert__body">
        <span ref="leftTitle" class="mt-alert__title created-title" tabindex="-1"
          >You left {{ left }}</span
        >
      </div>
    </div>
    <h1 id="logger-title" class="mt-page-title">Log a match</h1>

    <template v-if="decks.length === 0">
      <div class="mt-hint">
        <p class="mt-hint__title">Add a deck to start logging</p>
        <p class="mt-help">A deck is a name, a format and an archetype. No card list needed.</p>
      </div>
      <RouterLink :to="{ name: 'decks' }" class="mt-button mt-button--primary mt-button--block"
        ><svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 5v14M5 12h14" /></svg
        >Create a deck</RouterLink
      >
      <!-- Only its creator, an admin, is on a team just created. -->
      <section
        v-if="created && bootstrap?.capabilities.canInvite"
        class="invite"
        aria-labelledby="invite-title"
      >
        <h2 id="invite-title" class="invite__title">Invite your team</h2>
        <p class="mt-help">
          Nobody else is on {{ created }} yet. Create an invite link and send it to the people you
          play with. Matches you all log show up in Results.
        </p>
        <RouterLink :to="{ name: 'team' }" class="mt-button mt-button--secondary mt-button--block"
          >Create an invite link</RouterLink
        >
      </section>
    </template>

    <template v-else>
      <!-- Always present, so the success message is announced when it appears. -->
      <div class="mt-live" role="status">
        <div v-if="saved" class="mt-alert mt-alert--success">
          <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 12.5 9.5 18 20 6.5" />
          </svg>
          <div class="mt-alert__body">
            <span class="mt-alert__title">{{ saved.title }}</span>
            <template v-if="savedExtras.length">
              <span>{{
                [saved.deck.name, FORMATS[saved.deck.format], ...savedExtras].join(' · ')
              }}</span>
              <span
                ><RouterLink :to="{ name: 'match', params: { id: saved.match.id } }"
                  >View match</RouterLink
                ></span
              >
            </template>
            <span v-else
              >{{ saved.deck.name }} · {{ FORMATS[saved.deck.format] }} ·
              <RouterLink :to="{ name: 'match', params: { id: saved.match.id } }"
                >View match</RouterLink
              ></span
            >
          </div>
        </div>
      </div>
      <div v-if="summary" class="mt-alert mt-alert--danger" role="alert">
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7.5v5.5M12 16.5v.01" />
        </svg>
        <div class="mt-alert__body">
          <span class="mt-alert__title">Can't save yet</span>
          <span>{{ summary }}</span>
        </div>
      </div>
      <div v-else-if="draft.failed.value" class="mt-alert mt-alert--danger" role="alert">
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7.5v5.5M12 16.5v.01" />
        </svg>
        <div class="mt-alert__body">
          <span class="mt-alert__title">Couldn't save the match</span>
          <span>{{ failedText('Your entry is') }}</span>
        </div>
      </div>

      <div class="mt-logger__fields" :inert="draft.pending.value || undefined">
        <DeckPicker
          :decks="decks"
          :selected="selectedDeck"
          :unavailable="unavailable"
          :opponent-chosen="!!draft.opponent.value"
          :error="deckError"
          @select="chooseDeck"
        />
        <OpponentPicker
          ref="opponentPicker"
          :archetypes="catalog"
          :list-loaded="listLoaded"
          :format-label="selectedDeck ? FORMATS[selectedDeck.format] : ''"
          :value="draft.opponent.value"
          :error="opponentProblem ?? opponentError"
          :creating="creating"
          @select="draft.selectOpponent"
          @clear="draft.clearOpponent"
          @create="opponents.create"
        />
        <GameEditor :draft="draft" :save-attempted="saveAttempted" :error="resultError" />
        <TeammatePicker
          :value="draft.teammate.value"
          :teammates="roster.teammates.value"
          :status="roster.status.value"
          :is-former="roster.isFormer"
          :error="teammateError"
          @open="roster.load"
          @select="draft.selectTeammate"
          @clear="draft.clearTeammate"
        />
        <MatchDetailsField
          v-if="detailsOn"
          v-model:open="detailsOpen"
          :draft="draft"
          :errors="detailErrors"
        />
        <NoteField v-model:open="noteOpen" :draft="draft" :error="noteError" />
      </div>

      <button
        class="mt-button mt-button--primary mt-button--block mt-button--save"
        :class="{ 'mt-button--pending': draft.pending.value }"
        :type="draft.pending.value ? 'button' : 'submit'"
        :aria-disabled="draft.pending.value || undefined"
        :aria-busy="draft.pending.value || undefined"
      >
        <span v-if="draft.pending.value" class="mt-spinner" aria-hidden="true"></span>
        {{ draft.pending.value ? 'Saving…' : draft.failed.value ? 'Try again' : 'Save match' }}
      </button>
    </template>
    <dialog
      v-if="asking"
      ref="discardDialog"
      class="mt-sheet"
      role="alertdialog"
      aria-labelledby="logger-discard-title"
      aria-describedby="logger-discard-desc"
      v-on="discardEvents"
    >
      <div class="mt-sheet__header">
        <h2 id="logger-discard-title" class="mt-sheet__title">Discard this match?</h2>
      </div>
      <div class="lg-discard">
        <p id="logger-discard-desc">
          You started logging a match for {{ bootstrap?.team.name }}.
          {{ switchTo ? `Switching to ${switchTo}` : 'Switching teams' }} discards it.
        </p>
        <button
          class="mt-button mt-button--danger mt-button--block"
          type="button"
          @click="discardAndSwitch"
        >
          Discard and switch
        </button>
        <button
          ref="keepButton"
          class="mt-button mt-button--primary mt-button--block"
          type="button"
          @click="keepLogging"
        >
          Keep logging
        </button>
      </div>
    </dialog>
  </form>
</template>

<style scoped>
/* From design/mockups/441-teams.html (.tt-invite). */
.invite {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-2);
  margin-top: var(--mt-space-4);
  padding-top: var(--mt-space-4);
  border-top: var(--mt-border-width) solid var(--mt-color-border);
}
.invite__title,
.invite p {
  margin: 0;
}
.invite__title {
  font-size: var(--mt-text-lg);
  line-height: var(--mt-leading-tight);
}
.created-title:focus {
  outline: none;
}
.lg-discard {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-3);
  padding: var(--mt-space-4);
}
/* The shared sheet (src/assets/sheet.css); this one's header has no close button. */
.mt-sheet__header {
  justify-content: normal;
  padding: var(--mt-space-2) var(--mt-space-4);
}
</style>

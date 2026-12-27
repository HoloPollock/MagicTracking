<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  provide,
  ref,
  shallowRef,
  watch,
} from 'vue'
import { useRoute } from 'vue-router'
import type { TeamsResponse } from '../../shared/contracts/teams'
import { useFlag } from '../composables/useFlag'
import { loadTeamList, TEAM_LIST, useSession } from '../composables/useSession'
import { useSignOut } from '../composables/useSignOut'
import { writesPending } from '../lib/api'
import NameSheet from './NameSheet.vue'
import PageNotOpened from './PageNotOpened.vue'
import TeamSwitcher from './TeamSwitcher.vue'

const primary = [
  { to: 'logger', label: 'Log', icon: 'i-log' },
  { to: 'results', label: 'Results', icon: 'i-results' },
  { to: 'decks', label: 'Decks', icon: 'i-decks' },
]

const route = useRoute()
const { bootstrap } = useSession()
/** Admin links follow the server's capabilities, never the role name (PRODUCT_DESIGN §4). */
const canManageArchetypes = computed(
  () => bootstrap.value?.capabilities.canManageArchetypes ?? false,
)
const seasonsOn = useFlag('seasons')
const { signOutAndLeave } = useSignOut()
/** RouterLink marks only an exact match; a sub-page like match details names its section. */
const current = (to: string) => (route.name === to || route.meta.nav === to ? 'page' : undefined)
const moreOpen = ref(false)
const inTeam = computed(() => ['team', 'seasons', 'admin-archetypes'].includes(String(route.name)))
/** "Name saved" stays until the player navigates or opens the sheet again (mockup 228). */
const nameSaved = ref<string | null>(null)
watch(
  () => route.fullPath,
  () => {
    moreOpen.value = false
    nameSaved.value = null
  },
)

// ---- "Your name": opening closes the More menu; closing returns focus to whatever opened it,
// which is the More tab on mobile because the menu has gone.
const nameOpen = ref(false)
let nameOpener: HTMLElement | null = null
function openName(fromMenu: boolean, event: MouseEvent) {
  nameOpener = fromMenu ? moreButton.value : (event.currentTarget as HTMLElement)
  moreOpen.value = false
  nameSaved.value = null
  nameOpen.value = true
}
async function closeName(saved?: string) {
  nameOpen.value = false
  if (saved) nameSaved.value = saved
  await nextTick()
  nameOpener?.focus()
}

// ---- The team switcher (mockup 441), once `GET /teams` loads. The shell remounts on every team
// switch (App shows "Loading your team…" meanwhile), so one read per mount.
const teamList = shallowRef<TeamsResponse | null>(null)
provide(TEAM_LIST, teamList)
onMounted(async () => {
  try {
    teamList.value = await loadTeamList()
  } catch {
    // Without the list, the sidebar keeps the plain team name.
  }
})
const currentTeam = computed(() => String(route.params.teamId))
/** A switch waits for writes in flight, so the trigger is unavailable meanwhile (MULTI_TEAM §8). */
const switchBlocked = computed(() => writesPending.value > 0)
const switcherOpen = ref(false)
let switcherOpener: HTMLElement | null = null
function openSwitcher(fromMenu: boolean, event: MouseEvent) {
  if (switchBlocked.value) return
  switcherOpener = fromMenu ? moreButton.value : (event.currentTarget as HTMLElement)
  moreOpen.value = false
  switcherOpen.value = true
}
async function closeSwitcher() {
  switcherOpen.value = false
  await nextTick()
  // A switch remounts the shell, so the old opener is gone and focus is App's to place.
  if (switcherOpener?.isConnected) switcherOpener.focus()
}

const moreWrap = ref<HTMLElement | null>(null)
const moreButton = ref<HTMLButtonElement | null>(null)

function closeMore(refocus: boolean) {
  if (!moreOpen.value) return
  moreOpen.value = false
  if (refocus) moreButton.value?.focus()
}

function onPointerDown(event: PointerEvent) {
  if (!moreWrap.value?.contains(event.target as Node)) closeMore(false)
}

function onFocusOut(event: FocusEvent) {
  const next = event.relatedTarget as Node | null
  if (next && !moreWrap.value?.contains(next)) closeMore(false)
}

watch(moreOpen, (open) => {
  if (open) document.addEventListener('pointerdown', onPointerDown)
  else document.removeEventListener('pointerdown', onPointerDown)
})
onBeforeUnmount(() => document.removeEventListener('pointerdown', onPointerDown))
</script>

<template>
  <svg class="sprite" aria-hidden="true">
    <symbol id="i-log" viewBox="0 0 24 24">
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="M12 8v8M8 12h8" />
    </symbol>
    <symbol id="i-results" viewBox="0 0 24 24"><path d="M5 20V10M12 20V4M19 20v-7" /></symbol>
    <symbol id="i-decks" viewBox="0 0 24 24">
      <rect x="7" y="3" width="12" height="16" rx="2" />
      <path d="M4 7v12a2 2 0 0 0 2 2h9" />
    </symbol>
    <symbol id="i-team" viewBox="0 0 24 24">
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
      <path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6" />
    </symbol>
    <symbol id="i-more" viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16" /></symbol>
    <symbol id="i-chevron-right" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6" /></symbol>
    <symbol id="i-chevron" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6" /></symbol>
    <symbol id="i-tag" viewBox="0 0 24 24">
      <path d="M3 12V4h8l10 10-8 8z" />
      <circle cx="7.5" cy="8.5" r="1.5" />
    </symbol>
    <symbol id="i-calendar" viewBox="0 0 24 24">
      <rect x="4" y="5" width="16" height="15" rx="2" />
      <path d="M4 10h16M8 3v4M16 3v4" />
    </symbol>
  </svg>

  <div class="shell">
    <nav class="sidebar" aria-label="Main">
      <template v-if="teamList && bootstrap">
        <div class="sidebar__brand sidebar__brand--switch">MagicTracking</div>
        <button
          type="button"
          class="name-entry team-switch"
          aria-haspopup="dialog"
          :aria-expanded="switcherOpen"
          :aria-disabled="switchBlocked || undefined"
          :aria-describedby="switchBlocked ? 'switch-wait-side' : undefined"
          @click="openSwitcher(false, $event)"
        >
          <span class="name-entry__text"
            ><span class="name-entry__label">Current team</span>{{ ' '
            }}<span class="name-entry__name">{{ bootstrap.team.name }}</span></span
          ><svg class="icon" aria-hidden="true"><use href="#i-chevron" /></svg>
        </button>
        <p v-if="switchBlocked" id="switch-wait-side" class="mt-help switch-wait">
          Wait for the save to finish to switch teams.
        </p>
      </template>
      <div v-else class="sidebar__brand">
        MagicTracking<template v-if="bootstrap"
          ><span class="visually-hidden"> / </span
          ><span class="sidebar__team" :title="bootstrap.team.name">{{
            bootstrap.team.name
          }}</span></template
        >
      </div>
      <RouterLink
        v-for="item in primary"
        :key="item.to"
        :to="{ name: item.to }"
        class="sidebar__link"
        :aria-current="current(item.to)"
      >
        <svg class="icon" aria-hidden="true"><use :href="`#${item.icon}`" /></svg>{{ item.label }}
      </RouterLink>
      <span class="sidebar__group">Team</span>
      <RouterLink :to="{ name: 'team' }" class="sidebar__link">
        <svg class="icon" aria-hidden="true"><use href="#i-team" /></svg>Members
      </RouterLink>
      <RouterLink v-if="seasonsOn" :to="{ name: 'seasons' }" class="sidebar__link">
        <svg class="icon" aria-hidden="true"><use href="#i-calendar" /></svg>Seasons
      </RouterLink>
      <RouterLink
        v-if="canManageArchetypes"
        :to="{ name: 'admin-archetypes' }"
        class="sidebar__link"
      >
        <svg class="icon" aria-hidden="true"><use href="#i-tag" /></svg>Archetypes
      </RouterLink>
      <div class="sidebar__footer">
        <button
          type="button"
          class="name-entry"
          aria-haspopup="dialog"
          @click="openName(false, $event)"
        >
          <span class="name-entry__text"
            ><span class="name-entry__label">Your name</span
            ><span class="name-entry__name">{{ bootstrap?.viewer.displayName }}</span></span
          ><svg class="icon" aria-hidden="true"><use href="#i-chevron-right" /></svg>
        </button>
        <button type="button" class="mt-button mt-button--tertiary" @click="signOutAndLeave">
          Sign out
        </button>
      </div>
    </nav>

    <main id="main" tabindex="-1">
      <PageNotOpened class="page-not-opened" />
      <!-- Always mounted, so screen readers announce the alert when it appears inside. -->
      <div aria-live="polite">
        <div v-if="nameSaved" class="mt-alert mt-alert--success name-saved">
          <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 12.5 9.5 18 20 6.5" />
          </svg>
          <div class="mt-alert__body">
            <span class="mt-alert__title">Name saved</span
            ><span
              >Teammates now see you as {{ nameSaved
              }}{{ nameSaved.endsWith('.') ? '' : '.' }}</span
            >
          </div>
        </div>
      </div>
      <slot />
    </main>

    <nav class="tabbar" aria-label="Main">
      <RouterLink
        v-for="item in primary"
        :key="item.to"
        :to="{ name: item.to }"
        class="tabbar__item"
        :aria-current="current(item.to)"
      >
        <svg class="icon icon--lg" aria-hidden="true"><use :href="`#${item.icon}`" /></svg
        >{{ item.label }}
      </RouterLink>
      <div
        ref="moreWrap"
        class="tabbar__more"
        @keydown.escape="closeMore(true)"
        @focusout="onFocusOut"
      >
        <button
          ref="moreButton"
          type="button"
          class="tabbar__item"
          :class="{ 'tabbar__item--current': inTeam }"
          aria-controls="more-menu"
          :aria-expanded="moreOpen"
          @click="moreOpen = !moreOpen"
        >
          <svg class="icon icon--lg" aria-hidden="true"><use href="#i-more" /></svg>More<span
            v-if="inTeam"
            class="visually-hidden"
          >
            (current page)</span
          >
        </button>
        <ul v-if="moreOpen" id="more-menu" class="more-menu">
          <li v-if="teamList && bootstrap" class="more-menu__team">
            <button
              type="button"
              class="name-entry team-switch"
              aria-haspopup="dialog"
              :aria-expanded="switcherOpen"
              :aria-disabled="switchBlocked || undefined"
              :aria-describedby="switchBlocked ? 'switch-wait-menu' : undefined"
              @click="openSwitcher(true, $event)"
            >
              <span class="name-entry__text"
                ><span class="name-entry__label">Current team</span>{{ ' '
                }}<span class="name-entry__name">{{ bootstrap.team.name }}</span></span
              ><svg class="icon" aria-hidden="true"><use href="#i-chevron-right" /></svg>
            </button>
            <p v-if="switchBlocked" id="switch-wait-menu" class="mt-help switch-wait">
              Wait for the save to finish to switch teams.
            </p>
          </li>
          <li>
            <RouterLink :to="{ name: 'team' }" class="sidebar__link" @click="closeMore(true)">
              <svg class="icon" aria-hidden="true"><use href="#i-team" /></svg>Team
            </RouterLink>
          </li>
          <li v-if="seasonsOn">
            <RouterLink :to="{ name: 'seasons' }" class="sidebar__link" @click="closeMore(true)">
              <svg class="icon" aria-hidden="true"><use href="#i-calendar" /></svg>Seasons
            </RouterLink>
          </li>
          <li v-if="canManageArchetypes">
            <RouterLink
              :to="{ name: 'admin-archetypes' }"
              class="sidebar__link"
              @click="closeMore(true)"
            >
              <svg class="icon" aria-hidden="true"><use href="#i-tag" /></svg>Archetypes
            </RouterLink>
          </li>
          <li class="more-menu__account">
            <button
              type="button"
              class="name-entry"
              aria-haspopup="dialog"
              @click="openName(true, $event)"
            >
              <span class="name-entry__text"
                ><span class="name-entry__label">Your name</span
                ><span class="name-entry__name">{{ bootstrap?.viewer.displayName }}</span></span
              ><svg class="icon" aria-hidden="true"><use href="#i-chevron-right" /></svg>
            </button>
          </li>
          <li>
            <button type="button" class="sidebar__link more-menu__button" @click="signOutAndLeave">
              Sign out
            </button>
          </li>
        </ul>
      </div>
    </nav>
  </div>
  <NameSheet v-if="nameOpen" @close="closeName()" @saved="closeName" />
  <TeamSwitcher
    v-if="switcherOpen && teamList"
    :teams="teamList.teams"
    :current="currentTeam"
    @close="closeSwitcher"
  />
</template>

<style scoped>
.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.sprite {
  display: none;
}
.icon {
  width: 20px;
  height: 20px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.icon--lg {
  width: 24px;
  height: 24px;
}
main {
  padding: var(--mt-space-4);
  padding-bottom: calc(var(--mt-nav-height) + env(safe-area-inset-bottom) + var(--mt-space-4));
}
main:focus {
  outline: none;
}

/* Mobile: bottom tab bar */
.sidebar {
  display: none;
}
.tabbar {
  position: fixed;
  inset: auto 0 0;
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  height: calc(var(--mt-nav-height) + env(safe-area-inset-bottom));
  padding: 0 env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
  background: var(--mt-color-surface);
  border-top: var(--mt-border-width) solid var(--mt-color-border);
}
.tabbar__more {
  position: relative;
  display: grid;
}
.tabbar__item {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  position: relative;
  border: 0;
  background: none;
  color: var(--mt-color-text-muted);
  text-decoration: none;
  font-size: var(--mt-text-xs);
  font-weight: var(--mt-weight-semibold);
  cursor: pointer;
}
.tabbar__item[aria-current='page'],
.tabbar__item--current {
  color: var(--mt-color-accent-text);
  font-weight: var(--mt-weight-bold);
}
.tabbar__item[aria-current='page']::before,
.tabbar__item--current::before {
  content: '';
  position: absolute;
  top: 0;
  left: 25%;
  right: 25%;
  height: 3px;
  border-radius: 0 0 3px 3px;
  background: var(--mt-color-accent);
}
.more-menu {
  position: absolute;
  right: var(--mt-space-2);
  bottom: calc(100% + var(--mt-space-2));
  min-width: 200px;
  margin: 0;
  padding: var(--mt-space-2);
  list-style: none;
  background: var(--mt-color-surface);
  border: var(--mt-border-width) solid var(--mt-color-border);
  border-radius: var(--mt-radius-md);
}

.more-menu__account {
  margin-top: var(--mt-space-2);
  padding-top: var(--mt-space-2);
  border-top: var(--mt-border-width) solid var(--mt-color-border);
}
/* The "Your name" entry: label on top, the current name below (wrapping), chevron at the end. */
.name-entry {
  display: flex;
  align-items: center;
  gap: var(--mt-space-3);
  width: 100%;
  min-height: var(--mt-touch-min);
  padding: var(--mt-space-2) var(--mt-space-3);
  border: 0;
  border-radius: var(--mt-radius-md);
  background: none;
  color: var(--mt-color-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.name-entry__text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.name-entry__label {
  font-size: var(--mt-text-sm);
  color: var(--mt-color-text-muted);
}
.name-entry__name {
  font-weight: var(--mt-weight-semibold);
  overflow-wrap: anywhere;
}
.name-entry .icon {
  color: var(--mt-color-text-subtle);
}
.sidebar__footer .name-entry {
  margin: 0 calc(-1 * var(--mt-space-3)) var(--mt-space-1);
  width: calc(100% + 2 * var(--mt-space-3));
  font-size: var(--mt-text-md);
}
/* The "Current team" switcher trigger (mockup 441 .tt-switch). */
.sidebar > .team-switch {
  margin-bottom: var(--mt-space-3);
  border: var(--mt-border-width) solid var(--mt-color-border-strong);
}
.team-switch[aria-disabled='true'] {
  background: var(--mt-color-surface-sunken);
  cursor: default;
}
.team-switch[aria-disabled='true'] .name-entry__label,
.team-switch[aria-disabled='true'] .name-entry__name {
  color: var(--mt-color-text-subtle);
}
.switch-wait {
  padding: 0 var(--mt-space-3) var(--mt-space-2);
}
.more-menu__team {
  margin-bottom: var(--mt-space-2);
  padding-bottom: var(--mt-space-2);
  border-bottom: var(--mt-border-width) solid var(--mt-color-border);
}
.page-not-opened,
.name-saved {
  margin-bottom: var(--mt-space-4);
}
.more-menu__button {
  width: 100%;
  border: 0;
  background: none;
  font: inherit;
  font-weight: var(--mt-weight-semibold);
  cursor: pointer;
}

/* Desktop: left sidebar */
@media (min-width: 960px) {
  .shell {
    display: grid;
    grid-template-columns: var(--mt-sidebar-width) 1fr;
    min-height: 100vh;
  }
  .tabbar {
    display: none;
  }
  .sidebar {
    position: sticky;
    top: 0;
    height: 100vh;
    display: flex;
    flex-direction: column;
    gap: var(--mt-space-1);
    padding: var(--mt-space-4) var(--mt-space-3);
    background: var(--mt-color-surface);
    border-right: var(--mt-border-width) solid var(--mt-color-border);
  }
  .sidebar__footer {
    margin-top: auto;
    padding: var(--mt-space-3);
    border-top: var(--mt-border-width) solid var(--mt-color-border);
    font-size: var(--mt-text-sm);
    color: var(--mt-color-text-muted);
  }
  main {
    padding: var(--mt-space-6);
  }
}
.sidebar__brand {
  padding: 0 var(--mt-space-3) var(--mt-space-4);
  font-weight: var(--mt-weight-bold);
  font-size: var(--mt-text-lg);
  line-height: var(--mt-leading-tight);
}
.sidebar__brand--switch {
  padding-bottom: var(--mt-space-1);
}
.sidebar__team {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--mt-text-sm);
  font-weight: var(--mt-weight-regular);
  color: var(--mt-color-text-muted);
}
.sidebar__link {
  display: flex;
  align-items: center;
  gap: var(--mt-space-3);
  min-height: var(--mt-touch-min);
  padding: 0 var(--mt-space-3);
  border-radius: var(--mt-radius-md);
  color: var(--mt-color-text-muted);
  text-decoration: none;
  font-weight: var(--mt-weight-semibold);
}
.sidebar__link[aria-current='page'] {
  background: var(--mt-color-accent-soft);
  color: var(--mt-color-accent-text);
  box-shadow: inset 3px 0 0 var(--mt-color-accent);
}
.sidebar__group {
  margin: var(--mt-space-4) var(--mt-space-3) var(--mt-space-1);
  font-size: var(--mt-text-xs);
  font-weight: var(--mt-weight-semibold);
  color: var(--mt-color-text-muted);
}

@media (forced-colors: active) {
  .tabbar__item[aria-current='page'],
  .tabbar__item--current,
  .sidebar__link[aria-current='page'] {
    forced-color-adjust: none;
    background: Highlight;
    color: HighlightText;
  }
  .team-switch[aria-disabled='true'] .name-entry__label,
  .team-switch[aria-disabled='true'] .name-entry__name {
    color: GrayText;
  }
}
</style>

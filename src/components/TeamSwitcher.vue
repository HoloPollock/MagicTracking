<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import type { TeamSummary } from '../../shared/contracts/teams'
import { ROLE_LABEL } from '../lib/roles'

/**
 * "Your teams" (mockup 441 `switcher-*`): one link per active team, oldest first, then "Create a
 * team". A bottom sheet on mobile, a popover under the trigger on desktop.
 */
const props = defineProps<{ teams: readonly TeamSummary[]; current: string }>()
const emit = defineEmits<{ close: [] }>()
const route = useRoute()
const dialog = ref<HTMLDialogElement | null>(null)

// Pages that hold one team's record (a match) open the other team's Log instead.
const SAME_PAGE = new Set(['logger', 'results', 'decks', 'team', 'admin-archetypes'])
const pageFor = (teamId: string) => ({
  name: SAME_PAGE.has(String(route.name)) ? route.name! : 'logger',
  params: { teamId },
})

onMounted(async () => {
  dialog.value?.showModal()
  await nextTick()
  dialog.value?.querySelector<HTMLElement>('[aria-current="true"]')?.focus()
})
let unmounting = false
onBeforeUnmount(() => {
  unmounting = true
  dialog.value?.close()
})
function onNativeClose() {
  if (!unmounting) emit('close')
}
let pressedBackdrop = false
function onBackdropClick(event: MouseEvent) {
  if (pressedBackdrop && event.target === dialog.value) emit('close')
  pressedBackdrop = false
}
</script>

<template>
  <dialog
    ref="dialog"
    class="mt-sheet ts-sheet"
    aria-labelledby="team-switcher-title"
    @cancel.prevent="emit('close')"
    @close="onNativeClose"
    @pointerdown="pressedBackdrop = $event.target === dialog"
    @click="onBackdropClick"
  >
    <div class="mt-sheet__header">
      <h2 id="team-switcher-title" class="mt-sheet__title">Your teams</h2>
      <button class="mt-icon-button" type="button" aria-label="Close" @click="emit('close')">
        <svg class="ts-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
    </div>
    <ul class="ts-list">
      <li v-for="t in props.teams" :key="t.teamId">
        <!-- The current team only closes the panel: it is already open. -->
        <a
          v-if="t.teamId === props.current"
          class="ts-team"
          :href="$router.resolve(pageFor(t.teamId)).href"
          aria-current="true"
          @click.prevent="emit('close')"
        >
          <span class="ts-team__text"
            ><span class="ts-team__name">{{ t.name }}</span
            ><span class="ts-team__role">{{ ROLE_LABEL[t.role] }} · current team</span></span
          >
          <svg class="ts-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 12.5 9.5 18 20 6.5" />
          </svg>
        </a>
        <RouterLink v-else class="ts-team" :to="pageFor(t.teamId)" @click="emit('close')">
          <span class="ts-team__text"
            ><span class="ts-team__name">{{ t.name }}</span
            ><span class="ts-team__role">{{ ROLE_LABEL[t.role] }}</span></span
          >
        </RouterLink>
      </li>
    </ul>
    <div class="ts-footer">
      <RouterLink
        class="mt-button mt-button--tertiary"
        :to="{ name: 'create-team' }"
        @click="emit('close')"
      >
        <svg class="ts-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 5v14M5 12h14" /></svg
        >Create a team
      </RouterLink>
    </div>
  </dialog>
</template>

<style scoped>
/* From design/mockups/441-teams.html (.tt-switcher, .tt-team-list, .tt-team). */
.ts-sheet h2 {
  margin: 0;
}
.ts-icon {
  width: 20px;
  height: 20px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.ts-list {
  list-style: none;
  margin: 0;
  padding: var(--mt-space-2);
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-1);
}
.ts-team {
  display: flex;
  align-items: center;
  gap: var(--mt-space-3);
  min-height: var(--mt-touch-min);
  padding: var(--mt-space-2) var(--mt-space-3);
  border-radius: var(--mt-radius-md);
  color: var(--mt-color-text);
  text-decoration: none;
}
.ts-team__text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.ts-team__name {
  font-weight: var(--mt-weight-semibold);
  overflow-wrap: anywhere;
}
.ts-team__role {
  font-size: var(--mt-text-sm);
  color: var(--mt-color-text-muted);
}
.ts-team[aria-current='true'] {
  background: var(--mt-color-accent-soft);
  color: var(--mt-color-accent-text);
}
.ts-team[aria-current='true'] .ts-team__name,
.ts-team[aria-current='true'] .ts-team__role {
  color: var(--mt-color-accent-text);
}
.ts-footer {
  padding: var(--mt-space-2);
  border-top: var(--mt-border-width) solid var(--mt-color-border);
}
/* Desktop: a popover under its trigger, with no backdrop. */
@media (min-width: 960px) {
  dialog.ts-sheet {
    inset: 112px auto auto var(--mt-space-3);
    width: 300px;
    transform: none;
  }
  dialog.ts-sheet::backdrop {
    background: transparent;
  }
}
@media (forced-colors: active) {
  .ts-team[aria-current='true'] {
    forced-color-adjust: none;
    background: Highlight;
    color: HighlightText;
  }
  .ts-team[aria-current='true'] .ts-team__name,
  .ts-team[aria-current='true'] .ts-team__role {
    color: HighlightText;
  }
}
</style>

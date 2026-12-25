<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { TeamSummary } from '../../shared/contracts/teams'
import AuthLayout from '../components/AuthLayout.vue'
import { loadTeams, signOut } from '../composables/useSession'
import { ROLE_LABEL } from '../lib/roles'

/**
 * A team URL that failed is not a dead end (MULTI_TEAM §2): a 404 says the same for "doesn't exist"
 * and "not yours", so it leaks nothing; a 403 is the viewer's own removed membership.
 */
defineProps<{ removed: boolean }>()

const route = useRoute()
const router = useRouter()
/** The viewer's other active teams; with none, this page gives way to the no-team page. */
const teams = shallowRef<TeamSummary[]>([])
const loaded = ref(false)
let left = false
onUnmounted(() => (left = true))

/** Whatever held focus went with the page this one replaced: start again at the top of this one. */
function focusPage() {
  if (document.activeElement === document.body) document.getElementById('main')?.focus()
}

onMounted(async () => {
  focusPage()
  try {
    teams.value = (await loadTeams()).filter((t) => t.teamId !== route.params.teamId)
    if (left) return
    if (!teams.value.length) {
      await router.replace({ name: 'access-required' })
      await nextTick()
      return focusPage()
    }
  } catch {
    // The message alone still holds.
  }
  loaded.value = true
})

async function onSignOut() {
  await signOut()
  await router.push({ name: 'login' })
}
</script>

<template>
  <AuthLayout>
    <div class="mt-auth__intro">
      <template v-if="removed">
        <h1 class="mt-page-title">You're no longer on this team</h1>
        <p>
          Your past matches stay in its results. To come back, ask one of its admins to restore your
          access.
        </p>
      </template>
      <template v-else>
        <h1 class="mt-page-title">We can't find that team</h1>
        <p>Check the address, or go to one of your teams.</p>
      </template>
    </div>
    <div v-if="teams.length" class="yours">
      <h2 class="yours__title">Your teams</h2>
      <ul class="team-list">
        <li v-for="t in teams" :key="t.teamId">
          <RouterLink class="team" :to="{ name: 'logger', params: { teamId: t.teamId } }">
            <span class="team__text"
              ><span class="team__name">{{ t.name }}</span
              ><span class="team__role">{{ ROLE_LABEL[t.role] }}</span></span
            >
            <svg class="team__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="m9 6 6 6-6 6" />
            </svg>
          </RouterLink>
        </li>
      </ul>
    </div>
    <!-- The list couldn't load: still a way out, as on the access-required page. -->
    <button
      v-else-if="loaded"
      type="button"
      class="mt-button mt-button--secondary mt-button--block"
      @click="onSignOut"
    >
      Sign out
    </button>
  </AuthLayout>
</template>

<style scoped>
/* From design/mockups/441-teams.html (.tt-yours, .tt-team-list--plain, .tt-team). */
.yours {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-2);
}
.yours__title {
  margin: 0;
  font-size: var(--mt-text-sm);
  font-weight: var(--mt-weight-semibold);
  color: var(--mt-color-text-muted);
}
.team-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-1);
}
.team {
  display: flex;
  align-items: center;
  gap: var(--mt-space-3);
  min-height: var(--mt-touch-min);
  padding: var(--mt-space-2) var(--mt-space-3);
  border: var(--mt-border-width) solid var(--mt-color-border-strong);
  border-radius: var(--mt-radius-md);
  background: var(--mt-color-surface);
  color: var(--mt-color-text);
  text-decoration: none;
}
.team__text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.team__name {
  font-weight: var(--mt-weight-semibold);
  overflow-wrap: anywhere;
}
.team__role {
  font-size: var(--mt-text-sm);
  color: var(--mt-color-text-muted);
}
.team__icon {
  flex: none;
  width: 20px;
  height: 20px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
  color: var(--mt-color-text-subtle);
}
</style>

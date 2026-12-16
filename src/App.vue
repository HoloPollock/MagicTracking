<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppShell from './components/AppShell.vue'
import AlertBox from './components/AlertBox.vue'
import AuthLayout from './components/AuthLayout.vue'
import TeamUnavailablePage from './pages/TeamUnavailablePage.vue'
import { retrySession, useSession } from './composables/useSession'

const route = useRoute()
const router = useRouter()
const { status } = useSession()

// Private pages wait for the bootstrap; before the first navigation the route is not known yet.
const gate = computed(() => {
  if (route.matched.length === 0) return 'loading'
  if (route.meta.bare) return null
  // A landing path is never a page: the guard is still on its way into a team.
  if (status.value === 'ready' && !route.meta.landing) return null
  if (status.value === 'team-not-found' || status.value === 'team-removed') return status.value
  // Signed out or lost access: show loading, not the app, while the guard redirects.
  return status.value === 'failed' ? 'failed' : 'loading'
})

async function retry() {
  await retrySession()
  await router.replace({ path: route.fullPath, force: true })
  // The Try again button is gone now; put focus at the start of whatever replaced it.
  document.getElementById('main')?.focus()
}
</script>

<template>
  <a class="mt-skip-link" href="#main">Skip to content</a>
  <main
    v-if="gate === 'team-not-found' || gate === 'team-removed'"
    id="main"
    :key="String(route.params.teamId)"
    tabindex="-1"
  >
    <TeamUnavailablePage :removed="gate === 'team-removed'" />
  </main>
  <main v-else-if="gate" id="main" tabindex="-1">
    <AuthLayout>
      <h1 class="mt-sr-only">
        {{ gate === 'loading' ? 'Loading your team' : "Couldn't load MagicTracking" }}
      </h1>
      <div v-if="gate === 'loading'" class="mt-auth__status" role="status">
        <span class="mt-spinner mt-spinner--lg" aria-hidden="true"></span>
        <p class="mt-help">Loading your team…</p>
      </div>
      <template v-else>
        <AlertBox tone="danger" title="Couldn't load MagicTracking"
          >Check your connection, then try again.</AlertBox
        >
        <button type="button" class="mt-button mt-button--primary mt-button--block" @click="retry">
          Try again
        </button>
      </template>
    </AuthLayout>
  </main>
  <main v-else-if="route.meta.bare" id="main" tabindex="-1">
    <RouterView />
  </main>
  <AppShell v-else>
    <!-- Another team is another page: nothing on screen survives a switch (MULTI_TEAM §8). -->
    <RouterView :key="String(route.params.teamId)" />
  </AppShell>
</template>

<style scoped>
/* Focus lands here only to restart reading order (skip link, replaced page); not a control. */
main:focus {
  outline: none;
}
</style>

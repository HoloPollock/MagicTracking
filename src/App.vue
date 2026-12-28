<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppShell from './components/AppShell.vue'
import AuthLayout from './components/AuthLayout.vue'
import LoadFailed from './components/LoadFailed.vue'
import PageNotOpened from './components/PageNotOpened.vue'
import SigningOut from './components/SigningOut.vue'
import TeamUnavailablePage from './pages/TeamUnavailablePage.vue'
import { leaveFailedState, sessionTeam, useSession } from './composables/useSession'
import { reloadWithFreshCode } from './lib/reload'
import { failedPage } from './router/guards'

const route = useRoute()
const router = useRouter()
const { status, signingOutShown } = useSession()

const firstPageFailed = ref(false)
router.onError((_error, to) => {
  if (route.matched.length > 0) return
  router.options.history.replace((to.redirectedFrom ?? to).fullPath)
  firstPageFailed.value = true
})

// Private pages wait for the bootstrap; before the first navigation the route is not known yet.
const gate = computed(() => {
  if (route.matched.length === 0) return firstPageFailed.value ? 'first-page-failed' : 'loading'
  if (route.meta.bare) return null
  if (route.meta.landing && failedPage.value) return 'first-page-failed'
  // Read first: the team isn't reactive, but the status changes whenever it does.
  const loaded = status.value
  // The team being switched to can load before its page's code: it must not fill the page still here.
  if (!route.meta.landing && route.params.teamId !== sessionTeam()) return 'loading'
  // A landing path is never a page: the guard is still on its way into a team.
  if (loaded === 'ready' && !route.meta.landing) return null
  if (loaded === 'team-not-found' || loaded === 'team-removed') return loaded
  // Signed out or lost access: show loading, not the app, while the guard redirects.
  return loaded === 'failed' ? 'failed' : 'loading'
})

async function retry() {
  if (gate.value === 'first-page-failed') return reloadWithFreshCode()
  leaveFailedState()
  const { path, query, hash } = route
  // A page that didn't download is already logged and on screen (`failedPage`).
  await router.replace({ path, query, hash, force: true }).catch(() => undefined)
  // The Try again button is gone now; put focus at the start of whatever replaced it.
  document.getElementById('main')?.focus()
}
</script>

<template>
  <a v-if="gate !== 'first-page-failed'" class="mt-skip-link" href="#main">Skip to content</a>
  <!-- /join shows it itself: it keeps the invite, which is only in its memory, for after the answer. -->
  <main v-if="signingOutShown && route.name !== 'join'" id="main" tabindex="-1">
    <SigningOut />
  </main>
  <main
    v-else-if="gate === 'team-not-found' || gate === 'team-removed'"
    id="main"
    :key="String(route.params.teamId)"
    tabindex="-1"
  >
    <TeamUnavailablePage :removed="gate === 'team-removed'" />
  </main>
  <main v-else-if="gate" id="main" tabindex="-1">
    <AuthLayout :waiting="gate !== 'failed'">
      <template v-if="gate === 'loading'">
        <h1 class="mt-sr-only">Loading your team</h1>
        <div class="mt-auth__status" role="status">
          <span class="mt-spinner mt-spinner--lg" aria-hidden="true"></span>
          <p class="mt-help">Loading your team…</p>
        </div>
      </template>
      <LoadFailed v-else @retry="retry" />
    </AuthLayout>
  </main>
  <main v-else-if="route.meta.bare" id="main" tabindex="-1">
    <PageNotOpened v-if="route.name === 'not-found'" />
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

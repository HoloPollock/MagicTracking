<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, watchEffect } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AuthLayout from '../components/AuthLayout.vue'
import LoadFailed from '../components/LoadFailed.vue'
import { loadTeamList, signOut } from '../composables/useSession'
import { leftTeam } from '../composables/useWelcome'
import { ApiError } from '../lib/api'

const route = useRoute()
const router = useRouter()
/** The team whose access was removed (#109), from `GET /teams`. */
const removedFrom = ref<string | null>(null)
/** `no-team`: `GET /teams` confirmed there is none (mockup 441). */
const state = ref<'checking' | 'no-team' | 'failed'>('checking')
const title = ref<{ focus(): void } | null>(null)
let left = false
onUnmounted(() => (left = true))
onMounted(() => {
  leftTeam.value = null // the next team's logger is a new team's, not the one left
  return check()
})

watchEffect(() => {
  void route.fullPath // the router resets the title on every navigation, even to #main
  document.title =
    state.value === 'failed' ? "Couldn't load MagicTracking" : `${route.meta.title} · MagicTracking`
})

async function check() {
  state.value = 'checking'
  try {
    const list = await loadTeamList()
    if (left) return
    // Access came back (an admin re-added them): reload so the app bootstraps with it; the
    // spinner stays up until the page unloads.
    if (list.teams.length > 0) return window.location.assign('/')
    removedFrom.value = list.removedFrom?.teamName ?? null
    state.value = 'no-team'
  } catch (error) {
    if (left) return
    if (error instanceof ApiError && error.code === 'unauthenticated') {
      return router.replace({ name: 'login' })
    }
    state.value = 'failed'
  }
  await nextTick()
  // The answer replaces "Checking your access…", so read it out unless they moved on to a control.
  if (['BODY', 'MAIN'].includes(document.activeElement!.tagName)) title.value?.focus()
}

async function onSignOut() {
  await signOut()
  await router.push({ name: 'login' })
}
</script>

<template>
  <AuthLayout>
    <div v-if="state === 'checking'" class="mt-auth__status" role="status">
      <span class="mt-spinner mt-spinner--lg" aria-hidden="true"></span>
      <h1 class="mt-page-title">Checking your access…</h1>
    </div>
    <template v-else-if="state === 'no-team'">
      <div class="mt-auth__intro">
        <h1 ref="title" class="mt-page-title ar-title" tabindex="-1">You're not on a team yet</h1>
        <p>Create a team for the people you play with, or join one with an invite link.</p>
      </div>
      <!-- Names only the team; never its other members (MULTI_TEAM §2). -->
      <div v-if="removedFrom" class="mt-alert mt-alert--info">
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="5" y="11" width="14" height="10" rx="2" />
          <path d="M8 11V8a4 4 0 0 1 8 0v3" />
        </svg>
        <div class="mt-alert__body">
          <span class="mt-alert__title">Your access to {{ removedFrom }} was removed</span
          ><span
            >Your past matches stay in that team's results. To come back, ask one of its admins to
            restore your access.</span
          >
        </div>
      </div>
      <RouterLink
        :to="{ name: 'create-team' }"
        class="mt-button mt-button--primary mt-button--block"
        ><svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 5v14M5 12h14" /></svg
        >Create a team</RouterLink
      >
      <p class="mt-help">Have an invite? Open the link you were sent on this device.</p>
    </template>
    <LoadFailed v-else ref="title" @retry="check" />
    <button
      v-if="state !== 'checking'"
      type="button"
      class="mt-button mt-button--secondary mt-button--block"
      @click="onSignOut"
    >
      Sign out
    </button>
  </AuthLayout>
</template>

<style scoped>
.ar-title:focus {
  outline: none;
}
</style>

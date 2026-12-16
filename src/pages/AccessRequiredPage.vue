<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import AuthLayout from '../components/AuthLayout.vue'
import { loadTeamList, signOut } from '../composables/useSession'
import { leftTeam } from '../composables/useWelcome'

const router = useRouter()
/** The team whose access was removed (#109), from `GET /teams`; if the call fails, the generic copy is still right. */
const removedFrom = ref<string | null>(null)
const checking = ref(true)
/** With `multiTeam` on, this is the no-team page (mockup 441); the flag comes from `GET /teams`. */
const multiTeam = ref(false)
onMounted(async () => {
  leftTeam.value = null // the next team's logger is a new team's, not the one left
  try {
    const list = await loadTeamList()
    // Access came back (an admin re-added them): reload so the app bootstraps with it; the
    // spinner stays up until the page unloads.
    if (list.teams.length > 0) return window.location.assign('/')
    removedFrom.value = list.removedFrom?.teamName ?? null
    multiTeam.value = list.flags.multiTeam
  } catch {
    // A failed list falls through to the generic copy.
  }
  checking.value = false
})

async function onSignOut() {
  await signOut()
  await router.push({ name: 'login' })
}
</script>

<template>
  <AuthLayout>
    <div v-if="checking" class="mt-auth__status" role="status">
      <span class="mt-spinner mt-spinner--lg" aria-hidden="true"></span>
      <h1 class="mt-page-title">Checking your access…</h1>
    </div>
    <template v-else-if="multiTeam">
      <div class="mt-auth__intro">
        <h1 class="mt-page-title">You're not on a team yet</h1>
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
    <div v-else-if="removedFrom" class="mt-auth__intro">
      <h1 class="mt-page-title">Your team access was removed</h1>
      <p>
        An admin removed you from {{ removedFrom }}. Your past matches stay in the team's results.
        Signing in again won't restore access. To come back, ask an admin for a new invite link.
      </p>
    </div>
    <div v-else class="mt-auth__intro">
      <h1 class="mt-page-title">You're not on the team yet</h1>
      <p>
        To get in, ask a teammate for an invite link and open it on this device. Signing in again
        won't add you.
      </p>
    </div>
    <button
      v-if="!checking"
      type="button"
      class="mt-button mt-button--secondary mt-button--block"
      @click="onSignOut"
    >
      Sign out
    </button>
  </AuthLayout>
</template>

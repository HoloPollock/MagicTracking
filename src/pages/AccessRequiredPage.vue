<script setup lang="ts">
import { onMounted, ref, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import { accessResponseSchema, type AccessResponse } from '../../shared/contracts/access'
import AuthLayout from '../components/AuthLayout.vue'
import { signOut } from '../composables/useSession'
import { apiRequest } from '../lib/api'

const router = useRouter()
/** Why there's no access (#109). If the check fails, the generic copy is still right. */
const access = shallowRef<AccessResponse | null>(null)
const checking = ref(true)
onMounted(async () => {
  try {
    access.value = await apiRequest('/access', { schema: accessResponseSchema, timeoutMs: 10_000 })
    // Access came back (an admin re-added them): reload so the app bootstraps with it.
    if (access.value.access === 'active') window.location.assign('/')
  } catch {
    // Fall through to the generic copy.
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
    <div v-else-if="access?.access === 'removed'" class="mt-auth__intro">
      <h1 class="mt-page-title">Your team access was removed</h1>
      <p>
        An admin removed you from {{ access.teamName }}. Your past matches stay in the team's
        results. Signing in again won't restore access. To come back, ask an admin for a new invite
        link.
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

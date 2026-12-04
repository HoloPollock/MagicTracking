<script setup lang="ts">
import { onMounted, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import { accessResponseSchema, type AccessResponse } from '../../shared/contracts/access'
import AuthLayout from '../components/AuthLayout.vue'
import { signOut } from '../composables/useSession'
import { apiRequest } from '../lib/api'

const router = useRouter()
/** Why there's no access (#109). Until it answers, or if it fails, the generic copy shows. */
const access = shallowRef<AccessResponse | null>(null)
onMounted(async () => {
  try {
    access.value = await apiRequest('/access', { schema: accessResponseSchema, timeoutMs: 10_000 })
  } catch {
    // The generic "not on the team yet" copy is still right.
  }
})

async function onSignOut() {
  await signOut()
  await router.push({ name: 'login' })
}
</script>

<template>
  <AuthLayout>
    <div v-if="access?.access === 'removed'" class="mt-auth__intro">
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
      type="button"
      class="mt-button mt-button--secondary mt-button--block"
      @click="onSignOut"
    >
      Sign out
    </button>
  </AuthLayout>
</template>

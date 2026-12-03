<script setup lang="ts">
import { useRouter } from 'vue-router'
import AuthLayout from '../components/AuthLayout.vue'
import { signOut } from '../composables/useSession'

const router = useRouter()

async function onSignOut() {
  await signOut()
  await router.push({ name: 'login' })
}
</script>

<template>
  <AuthLayout>
    <div class="mt-auth__intro">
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

<script setup lang="ts">
import { onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AlertBox from '../components/AlertBox.vue'
import AuthLayout from '../components/AuthLayout.vue'
import ProviderButtons from '../components/ProviderButtons.vue'

const route = useRoute()
const router = useRouter()

// shortcut: the token only leaves the visible URL for now (FRONTEND_ARCHITECTURE §7). Read it
// from the route before this and send it to the server once the invite-exchange contract exists.
onMounted(() => {
  if (route.params.token) void router.replace({ name: 'join' })
})
</script>

<template>
  <AuthLayout>
    <div class="mt-auth__intro">
      <h1 class="mt-page-title">Join your team</h1>
      <p>You've been invited to log matches with your team. Sign in to join as a member.</p>
    </div>
    <ProviderButtons callback-url="/" />
    <AlertBox tone="info" title="Pick one and stick with it"
      >Google and Discord make separate accounts, and they can't be joined later. Choose the one
      you'll use every time.</AlertBox
    >
  </AuthLayout>
</template>

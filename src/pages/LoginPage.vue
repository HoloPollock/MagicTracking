<script setup lang="ts">
import { ref } from 'vue'
import { useRoute } from 'vue-router'
import AlertBox from '../components/AlertBox.vue'
import AuthLayout from '../components/AuthLayout.vue'
import ProviderButtons from '../components/ProviderButtons.vue'
import { safeNextPath } from '../router/guards'

const route = useRoute()
const failed = ref(false)
</script>

<template>
  <AuthLayout>
    <div class="mt-auth__intro">
      <h1 class="mt-page-title">Sign in</h1>
      <p v-if="!failed">Log your matches and see how your team's decks are doing.</p>
    </div>
    <ProviderButtons :callback-url="safeNextPath(route.query.next)" @failed="failed = true" />
    <AlertBox tone="info" title="Always use the same one">
      Google and Discord make separate accounts, and they can't be joined later. If you've signed in
      before, pick the one you used then.
    </AlertBox>
    <p v-if="!failed" class="mt-help">New to the team? Open the invite link a teammate sent you.</p>
  </AuthLayout>
</template>

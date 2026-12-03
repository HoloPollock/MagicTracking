<script setup lang="ts">
import { ref } from 'vue'
import { useRoute } from 'vue-router'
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
    <div v-if="failed" class="mt-alert mt-alert--danger" role="alert">
      <div class="mt-alert__body">
        <span class="mt-alert__title">Sign-in didn't finish</span>
        <span
          >It may have been cancelled, or the connection dropped. Choose the same option to try
          again.</span
        >
      </div>
    </div>
    <ProviderButtons :callback-u-r-l="safeNextPath(route.query.next)" @failed="failed = true" />
    <div class="mt-alert mt-alert--info">
      <div class="mt-alert__body">
        <span class="mt-alert__title">Always use the same one</span>
        <span>
          Google and Discord make separate accounts, and they can't be joined later. If you've
          signed in before, pick the one you used then.
        </span>
      </div>
    </div>
    <p v-if="!failed" class="mt-help">New to the team? Open the invite link a teammate sent you.</p>
  </AuthLayout>
</template>

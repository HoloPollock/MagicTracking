<script setup lang="ts">
import { onMounted, ref, watchPostEffect } from 'vue'
import { useRoute } from 'vue-router'
import AuthLayout from './AuthLayout.vue'

const route = useRoute()
// Added after mount, so screen readers announce the words.
const mounted = ref(false)
onMounted(() => {
  mounted.value = true
  document.getElementById('main')?.focus()
})

watchPostEffect(() => {
  void route.fullPath // the router sets the page's own title on every change
  document.title = 'Signing out… · MagicTracking'
})
</script>

<template>
  <AuthLayout waiting>
    <div class="mt-auth__status" role="status">
      <template v-if="mounted">
        <span class="mt-spinner mt-spinner--lg" aria-hidden="true"></span>
        <h1 class="mt-page-title">Signing out…</h1>
        <p class="mt-help">Keep this page open until it finishes.</p>
      </template>
    </div>
  </AuthLayout>
</template>

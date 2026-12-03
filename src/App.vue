<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppShell from './components/AppShell.vue'
import AlertBox from './components/AlertBox.vue'
import AuthLayout from './components/AuthLayout.vue'
import { retrySession, useSession } from './composables/useSession'

const route = useRoute()
const router = useRouter()
const { status } = useSession()

// Private pages wait for the bootstrap; before the first navigation the route is not known yet.
const gate = computed(() => {
  if (route.matched.length === 0) return 'loading'
  if (route.meta.bare) return null
  if (status.value === 'ready') return null
  // Signed out or lost access: show loading, not the app, while the guard redirects.
  return status.value === 'failed' ? 'failed' : 'loading'
})

async function retry() {
  await retrySession()
  await router.replace({ path: route.fullPath, force: true })
  // The Try again button is gone now; put focus at the start of whatever replaced it.
  document.getElementById('main')?.focus()
}
</script>

<template>
  <a class="skip-link" href="#main">Skip to content</a>
  <main v-if="gate" id="main" tabindex="-1">
    <AuthLayout>
      <h1 class="mt-sr-only">
        {{ gate === 'loading' ? 'Loading your team' : "Couldn't load MagicTracking" }}
      </h1>
      <div v-if="gate === 'loading'" class="mt-auth__status" role="status">
        <span class="mt-spinner mt-spinner--lg" aria-hidden="true"></span>
        <p class="mt-help">Loading your team…</p>
      </div>
      <template v-else>
        <AlertBox tone="danger" title="Couldn't load MagicTracking"
          >Check your connection, then try again.</AlertBox
        >
        <button type="button" class="mt-button mt-button--primary mt-button--block" @click="retry">
          Try again
        </button>
      </template>
    </AuthLayout>
  </main>
  <main v-else-if="route.meta.bare" id="main" tabindex="-1">
    <RouterView />
  </main>
  <AppShell v-else>
    <RouterView />
  </AppShell>
</template>

<style>
*,
*::before,
*::after {
  box-sizing: border-box;
}
html {
  -webkit-text-size-adjust: 100%;
  /* Keep focused elements clear of the fixed mobile tab bar (WCAG 2.4.11). */
  scroll-padding-bottom: calc(
    var(--mt-nav-height) + env(safe-area-inset-bottom) + var(--mt-space-4)
  );
}
body {
  margin: 0;
  /* viewport-fit=cover: keep content clear of a landscape notch. */
  padding-inline: env(safe-area-inset-left) env(safe-area-inset-right);
  background: var(--mt-color-bg);
  color: var(--mt-color-text);
  font-family: var(--mt-font-sans);
  font-size: var(--mt-text-md);
  line-height: var(--mt-leading-normal);
}
button {
  font: inherit;
}
:focus-visible {
  outline: var(--mt-focus-width) solid var(--mt-color-focus);
  outline-offset: var(--mt-focus-offset);
}
.skip-link {
  position: absolute;
  left: var(--mt-space-4);
  top: var(--mt-space-2);
  z-index: var(--mt-z-toast);
  padding: var(--mt-space-3) var(--mt-space-4);
  border-radius: var(--mt-radius-md);
  background: var(--mt-color-accent);
  color: var(--mt-color-on-accent);
  font-weight: var(--mt-weight-semibold);
  transform: translateY(-200%);
}
.skip-link:focus {
  transform: none;
}
</style>

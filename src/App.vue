<script setup lang="ts">
import { useRoute } from 'vue-router'
import AppShell from './components/AppShell.vue'

const route = useRoute()
</script>

<template>
  <a class="skip-link" href="#main">Skip to content</a>
  <main v-if="route.meta.bare" id="main" tabindex="-1">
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

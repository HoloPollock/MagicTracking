<script setup lang="ts">
import PageNotOpened from './PageNotOpened.vue'

/**
 * `wide`: the 560px reading column (privacy page) instead of the 400px sign-in one.
 * `brandHeading`: the wordmark is the page's `<h1>` (sign-in); elsewhere it is a `<p>` and the page
 * keeps its own `<h1>`. The `lead` slot sits right under the wordmark.
 * `waiting`: no page is on screen yet, so the message about one that didn't open isn't either.
 */
defineProps<{ wide?: boolean; brandHeading?: boolean; waiting?: boolean }>()
</script>

<template>
  <div class="mt-auth" :class="{ 'mt-auth--wide': wide }">
    <div class="mt-auth__panel">
      <div class="mt-auth__head">
        <component :is="brandHeading ? 'h1' : 'p'" class="mt-wordmark">
          <svg class="mt-wordmark__mark" viewBox="0 0 36 36" aria-hidden="true" focusable="false">
            <rect class="mt-wordmark__tile" width="36" height="36" rx="10" />
            <path
              class="mt-wordmark__tally"
              d="M11 10.5v15M16 10.5v15M21 10.5v15M26 10.5v15M8 23.5l20-11"
            /></svg
          ><span>MagicTracking</span>
        </component>
        <slot name="lead" />
      </div>
      <PageNotOpened v-if="!waiting" />
      <slot />
    </div>
  </div>
</template>

<style scoped>
.mt-auth {
  min-height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-start;
  padding: var(--mt-space-10) var(--mt-space-4) var(--mt-space-8);
}
.mt-auth__panel {
  width: 100%;
  max-width: 400px;
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-5);
}
.mt-auth__head {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-3);
}
.mt-wordmark {
  margin: 0;
}
:slotted(.mt-auth__lead) {
  color: var(--mt-color-text-muted);
}
:slotted(.mt-auth__intro) {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-2);
}
:slotted(.mt-auth__intro) p {
  color: var(--mt-color-text-muted);
}
:slotted(.mt-auth__status) {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--mt-space-3);
  padding: var(--mt-space-8) 0;
  text-align: center;
}
.mt-auth--wide .mt-auth__panel {
  max-width: var(--mt-content-narrow);
  gap: var(--mt-space-6);
}
@media (min-width: 960px) {
  .mt-auth {
    justify-content: center;
    padding-top: var(--mt-space-12);
  }
  .mt-auth__panel {
    max-width: 440px;
    padding: var(--mt-space-8);
    background: var(--mt-color-surface);
    border: var(--mt-border-width) solid var(--mt-color-border);
    border-radius: var(--mt-radius-lg);
  }
  .mt-auth--wide .mt-auth__panel {
    max-width: calc(var(--mt-content-narrow) + 2 * var(--mt-space-8));
  }
}
:slotted(:is(h1, p)),
:slotted(.mt-auth__intro) :is(h1, p),
:slotted(.mt-auth__status) :is(h1, p) {
  margin: 0;
}
</style>

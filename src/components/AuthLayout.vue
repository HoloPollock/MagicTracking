<script setup lang="ts">
/** `wide`: the 560px reading column (privacy page) instead of the 400px sign-in one. */
defineProps<{ wide?: boolean }>()
</script>

<template>
  <div class="mt-auth" :class="{ 'mt-auth--wide': wide }">
    <div class="mt-auth__panel">
      <p class="mt-auth__brand">MagicTracking</p>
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
.mt-auth__brand {
  margin: 0;
  font-size: var(--mt-text-lg);
  font-weight: var(--mt-weight-bold);
  line-height: var(--mt-leading-tight);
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

<script setup lang="ts">
defineProps<{ tone: 'danger' | 'info'; title: string }>()
</script>

<!-- Danger alerts announce themselves; info alerts are static guidance (mockup 17). -->
<template>
  <div
    class="mt-alert"
    :class="`mt-alert--${tone}`"
    :role="tone === 'danger' ? 'alert' : undefined"
  >
    <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path :d="tone === 'danger' ? 'M12 7.5v5.5M12 16.5v.01' : 'M12 11v5.5M12 7.5v.01'" />
    </svg>
    <div class="mt-alert__body">
      <span class="mt-alert__title">{{ title }}</span>
      <span><slot /></span>
    </div>
  </div>
</template>

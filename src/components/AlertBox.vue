<script setup lang="ts">
defineProps<{ tone: 'danger' | 'warning' | 'info' | 'success'; title: string }>()
const ICONS = {
  danger: 'M12 7.5v5.5M12 16.5v.01',
  warning: 'M12 7.5v5.5M12 16.5v.01',
  info: 'M12 11v5.5M12 7.5v.01',
  success: 'M4 12.5 9.5 18 20 6.5',
}
</script>

<!-- Danger and warning alerts announce themselves; info alerts are static guidance (mockup 17). A success alert
     goes in the page's own live region. -->
<template>
  <div
    class="mt-alert"
    :class="`mt-alert--${tone}`"
    :role="tone === 'danger' || tone === 'warning' ? 'alert' : undefined"
  >
    <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
      <circle v-if="tone !== 'success'" cx="12" cy="12" r="9" />
      <path :d="ICONS[tone]" />
    </svg>
    <div class="mt-alert__body">
      <span class="mt-alert__title">{{ title }}</span>
      <span><slot /></span>
      <slot name="action" />
    </div>
    <slot name="close" />
  </div>
</template>

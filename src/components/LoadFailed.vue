<script setup lang="ts">
import { useTemplateRef } from 'vue'
import AlertBox from './AlertBox.vue'

defineEmits<{ retry: [] }>()
const heading = useTemplateRef('heading')
defineExpose({ focus: () => heading.value?.focus() })
</script>

<template>
  <h1 ref="heading" class="mt-sr-only" tabindex="-1">Couldn't load MagicTracking</h1>
  <AlertBox tone="danger" title="Couldn't load MagicTracking"
    >Check your connection, then try again.</AlertBox
  >
  <button
    type="button"
    class="mt-button mt-button--primary mt-button--block"
    @click="$emit('retry')"
  >
    Try again
  </button>
</template>

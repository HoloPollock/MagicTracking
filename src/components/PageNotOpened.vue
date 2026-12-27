<script setup lang="ts">
import { nextTick, onMounted, useTemplateRef, watch } from 'vue'
import AlertBox from './AlertBox.vue'
import { useSession } from '../composables/useSession'
import { openWithFreshCode } from '../lib/reload'
import { failedPage } from '../router/guards'

const { signingOutShown } = useSession()
const alert = useTemplateRef<InstanceType<typeof AlertBox>>('alert')
const buttons = () => [...(alert.value?.$el.querySelectorAll('button') ?? [])] as HTMLElement[]
const show = () => alert.value?.$el.scrollIntoView({ block: 'nearest', behavior: 'instant' })

onMounted(show)
watch(failedPage, async () => {
  const focused = buttons().findIndex((button) => button === document.activeElement)
  await nextTick()
  buttons()[focused]?.focus()
  show()
})

function close() {
  failedPage.value = null
  document.getElementById('main')?.focus()
}
</script>

<template>
  <AlertBox
    v-if="failedPage && !signingOutShown"
    ref="alert"
    :key="failedPage.times"
    class="page-not-opened"
    tone="danger"
    :title="failedPage.times > 1 ? 'Still couldn\'t open that page' : 'Couldn\'t open that page'"
  >
    {{
      failedPage.times > 1
        ? 'Nothing here was lost. Save any changes, then use Try again, which reloads the app. If it keeps failing, wait a few minutes.'
        : 'Nothing here was lost. Check your connection, then try again. Trying again reloads the app, so save any changes first.'
    }}
    <template #action>
      <button
        type="button"
        class="mt-button mt-button--secondary"
        @click="openWithFreshCode(failedPage.address)"
      >
        Try again
      </button>
    </template>
    <template #close>
      <button type="button" class="mt-icon-button" aria-label="Close message" @click="close">
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
    </template>
  </AlertBox>
</template>

<style scoped>
.page-not-opened {
  scroll-margin-top: var(--mt-space-4);
}
.mt-button {
  align-self: flex-start;
  margin-top: var(--mt-space-2);
}
.mt-icon-button {
  flex: none;
  margin: calc(-1 * var(--mt-space-2)) calc(-1 * var(--mt-space-3)) 0 0;
  color: inherit;
}
</style>

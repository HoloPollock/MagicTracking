<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import AlertBox from './AlertBox.vue'
import { authClient, providerLabels, type Provider } from '../lib/auth'

const props = defineProps<{ callbackUrl: string }>()
const emit = defineEmits<{ failed: [] }>()
const pending = ref<Provider | null>(null)
const failed = ref(false)

// Back from the provider can restore this page from the bfcache with the button still pending.
const reset = () => (pending.value = null)
onMounted(() => window.addEventListener('pageshow', reset))
onBeforeUnmount(() => window.removeEventListener('pageshow', reset))

async function start(provider: Provider) {
  if (pending.value) return // aria-disabled keeps focus, so ignore repeat presses here
  pending.value = provider
  failed.value = false
  try {
    await authClient.signIn(provider, props.callbackUrl)
  } catch {
    pending.value = null
    failed.value = true
    emit('failed')
  }
}
</script>

<template>
  <AlertBox v-if="failed" tone="danger" title="Sign-in didn't finish">
    It may have been cancelled, or the connection dropped. Choose the same option to try again.
  </AlertBox>
  <div class="mt-auth__actions">
    <button
      v-for="(label, provider) in providerLabels"
      :key="provider"
      type="button"
      class="mt-button mt-button--secondary mt-button--block"
      :aria-busy="pending === provider ? 'true' : undefined"
      :aria-disabled="pending && pending !== provider ? 'true' : undefined"
      @click="start(provider)"
    >
      <template v-if="pending === provider">
        <span class="mt-spinner" aria-hidden="true"></span>Opening {{ label }}…
      </template>
      <template v-else>Continue with {{ label }}</template>
    </button>
  </div>
</template>

<style scoped>
.mt-auth__actions {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-3);
}
</style>

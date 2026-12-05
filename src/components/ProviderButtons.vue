<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import AlertBox from './AlertBox.vue'
import { authClient, providerLabels, rememberAttempt, type Provider } from '../lib/auth'

const props = defineProps<{
  callbackUrl: string
  /** Shown first as the primary choice (the account's provider after a conflict). */
  primary?: Provider | null | undefined
  /** The server reported that the last sign-in didn't finish (`/login?error=sign_in_failed`). */
  failedBefore?: boolean
}>()
const emit = defineEmits<{ failed: []; started: [] }>()
const pending = ref<Provider | null>(null)
const failed = ref(false)
const providers = computed(() => {
  const all = Object.keys(providerLabels) as Provider[]
  return props.primary ? [props.primary, ...all.filter((p) => p !== props.primary)] : all
})

// Back from the provider can restore this page from the bfcache with the button still pending.
const reset = () => (pending.value = null)
onMounted(() => {
  window.addEventListener('pageshow', reset)
  // Inserted after mount, so screen readers announce the alert (one present on load often isn't).
  if (props.failedBefore) failed.value = true
})
onBeforeUnmount(() => window.removeEventListener('pageshow', reset))

async function start(provider: Provider) {
  if (pending.value) return // aria-disabled keeps focus, so ignore repeat presses here
  pending.value = provider
  failed.value = false
  rememberAttempt(provider)
  emit('started')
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
      v-for="provider in providers"
      :key="provider"
      type="button"
      class="mt-button mt-button--block"
      :class="provider === primary ? 'mt-button--primary' : 'mt-button--secondary'"
      :aria-busy="pending === provider ? 'true' : undefined"
      :aria-disabled="pending && pending !== provider ? 'true' : undefined"
      @click="start(provider)"
    >
      <template v-if="pending === provider">
        <span class="mt-spinner" aria-hidden="true"></span>Opening {{ providerLabels[provider] }}…
      </template>
      <template v-else>Continue with {{ providerLabels[provider] }}</template>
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

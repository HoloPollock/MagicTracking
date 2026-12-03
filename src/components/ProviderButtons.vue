<script setup lang="ts">
import { ref } from 'vue'
import { authClient, providerLabels, type Provider } from '../lib/auth'

const props = defineProps<{ callbackURL: string }>()
const emit = defineEmits<{ failed: [] }>()
const pending = ref<Provider | null>(null)

async function start(provider: Provider) {
  if (pending.value) return // aria-disabled keeps focus, so ignore repeat presses here
  pending.value = provider
  try {
    await authClient.signIn(provider, props.callbackURL)
  } catch {
    pending.value = null
    emit('failed')
  }
}
</script>

<template>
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

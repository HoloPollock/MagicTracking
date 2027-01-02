<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import AlertBox from './AlertBox.vue'
import discordBlack from '../assets/discord-symbol-black.svg'
import discordWhite from '../assets/discord-symbol-white.svg'
import googleG from '../assets/google-g.png'
import { authClient, providerLabels, rememberAttempt, type Provider } from '../lib/auth'

const props = defineProps<{
  callbackUrl: string
  /** Shown first (the account's provider after a conflict); no accent fill, per Google's rules. */
  primary?: Provider | null | undefined
  /** The server reported that the last sign-in didn't finish (`/login?error=sign_in_failed`). */
  failedBefore?: boolean
  /** Resolving `false` stays on this page. */
  beforeSignIn?: () => Promise<boolean>
}>()
const emit = defineEmits<{ failed: [] }>()
const pending = ref<Provider | null>(null)
const failed = ref(false)
const providers = computed(() => {
  const all = Object.keys(providerLabels) as Provider[]
  return props.primary ? [props.primary, ...all.filter((p) => p !== props.primary)] : all
})

// Back from the provider can restore this page from the bfcache with the button still pending.
let press = 0
function reset({ persisted }: PageTransitionEvent) {
  if (!persisted) return
  press++
  pending.value = null
}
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
  const mine = ++press
  try {
    if (props.beforeSignIn && !(await props.beforeSignIn())) return
    if (mine !== press) return
    await authClient.signIn(provider, props.callbackUrl)
  } catch {
    if (mine !== press) return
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
      class="mt-button mt-button--block mt-provider"
      :class="provider === 'google' ? 'mt-provider--google' : 'mt-button--secondary'"
      :aria-busy="pending === provider ? 'true' : undefined"
      :aria-disabled="pending && pending !== provider ? 'true' : undefined"
      @click="start(provider)"
    >
      <span v-if="pending === provider" class="mt-spinner" aria-hidden="true"></span>
      <img
        v-else-if="provider === 'google'"
        class="mt-provider__logo"
        :src="googleG"
        alt=""
        width="20"
        height="20"
      />
      <template v-else>
        <img
          class="mt-provider__logo mt-provider__logo--on-light"
          :src="discordBlack"
          alt=""
          width="21"
          height="16"
        /><img
          class="mt-provider__logo mt-provider__logo--on-dark"
          :src="discordWhite"
          alt=""
          width="21"
          height="16"
        />
      </template>
      <span v-if="pending === provider">Opening {{ providerLabels[provider] }}…</span>
      <span v-else>Continue with {{ providerLabels[provider] }}</span>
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

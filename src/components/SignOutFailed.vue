<script lang="ts">
const failedAgain = shallowRef<ApiError | null>(null)
</script>

<script setup lang="ts">
import { onMounted, onUnmounted, ref, shallowRef, watch, watchPostEffect } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AlertBox from './AlertBox.vue'
import { signOut } from '../composables/useSession'
import { signInPage } from '../composables/useSignOut'
import type { ApiError } from '../lib/api'
import { errorText } from '../lib/errorText'

const route = useRoute()
const router = useRouter()
const alertKey = ref(0)
const busy = ref(false)
onMounted(() => {
  alertKey.value++
  if (failedAgain.value) document.getElementById('main')?.focus()
})
watch(failedAgain, () => alertKey.value++)
onUnmounted(() => (failedAgain.value = null))

watchPostEffect(() => {
  void route.fullPath
  document.title = "Sign-out didn't finish · MagicTracking"
})

async function tryAgain() {
  busy.value = true
  const error = await signOut()
  if (error) {
    failedAgain.value = error
    await router.push(signInPage(true))
    busy.value = false
    return
  }
  await router.replace(signInPage(false))
  document.getElementById('main')?.focus()
}
</script>

<template>
  <h2 class="mt-sr-only">Sign out</h2>
  <AlertBox
    v-if="alertKey"
    :key="alertKey"
    tone="danger"
    :title="failedAgain ? 'Sign-out still didn\'t finish' : 'Sign-out didn\'t finish'"
  >
    You may still be signed in on this browser, so the next person to use it could get into your
    account. {{ failedAgain ? errorText(failedAgain) : 'Try again before you leave.' }}
  </AlertBox>
  <button
    type="button"
    class="mt-button mt-button--primary mt-button--block"
    :aria-busy="busy || undefined"
    :aria-disabled="busy || undefined"
    @click="tryAgain"
  >
    <span v-if="busy" class="mt-spinner" aria-hidden="true"></span>
    <span>{{ busy ? 'Signing out…' : 'Try again' }}</span>
  </button>
</template>

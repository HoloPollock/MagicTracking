<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, watchPostEffect } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AlertBox from './AlertBox.vue'
import { signOut } from '../composables/useSession'
import { signInPage, useSignOut } from '../composables/useSignOut'
import type { ApiError } from '../lib/api'
import { errorText } from '../lib/errorText'

const route = useRoute()
const router = useRouter()
const { leave } = useSignOut()
const alertKey = ref(0)
const failedAgain = shallowRef<ApiError | null>(null)
const busy = ref(false)
let left = false
onMounted(() => alertKey.value++)
onBeforeUnmount(() => (left = true))

watchPostEffect(() => {
  void route.fullPath
  document.title = "Sign-out didn't finish · MagicTracking"
})

async function tryAgain() {
  if (busy.value) return
  busy.value = true
  const error = await signOut()
  if (left) return leave(error)
  if (error) {
    await router.push(signInPage(true))
    failedAgain.value = error
    alertKey.value++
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

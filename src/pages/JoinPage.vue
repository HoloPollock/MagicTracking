<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watchEffect } from 'vue'
import { onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import {
  invitePreviewResponseSchema,
  type InvitePreviewResponse,
} from '../../shared/contracts/access'
import AlertBox from '../components/AlertBox.vue'
import AuthLayout from '../components/AuthLayout.vue'
import ProviderButtons from '../components/ProviderButtons.vue'
import { apiRequest } from '../lib/api'

const route = useRoute()
const router = useRouter()

/**
 * The raw token lives only in this component's memory: it's read once, removed from the visible
 * URL, and sent in a POST body, never rendered or logged (FRONTEND_ARCHITECTURE §7).
 */
let token = route.hash.slice(1)
const preview = shallowRef<InvitePreviewResponse | null>(null)
const failed = ref(false)
/** No token: a reload after it left the URL, or a bare /join. The link itself may be fine. */
const missing = ref(!token)
const heading = ref<HTMLHeadingElement | null>(null)
let request: AbortController | null = null
onBeforeUnmount(() => request?.abort())

async function check() {
  if (missing.value || request) return
  failed.value = false
  request = new AbortController()
  try {
    // The server answers `invalid` for a short or malformed token, so there's no pre-check here.
    preview.value = await apiRequest('/invites/preview', {
      method: 'POST',
      body: { token },
      schema: invitePreviewResponseSchema,
      signal: request.signal,
      timeoutMs: 10_000,
    })
  } catch {
    if (!request.signal.aborted) failed.value = true
  } finally {
    request = null
  }
}
/** Try again disappears with the result, so focus goes to the new heading. */
async function retry() {
  await check()
  await nextTick()
  heading.value?.focus()
}
/**
 * Another invite link opened in this tab changes only the hash, so the page stays mounted: read
 * the new token, drop it from the URL too, and check it instead of the old one.
 */
onBeforeRouteUpdate((to) => {
  if (!to.hash) return
  request?.abort()
  request = null
  token = to.hash.slice(1)
  missing.value = !token
  preview.value = null
  failed.value = false
  void nextTick(check)
  return { name: 'join', replace: true }
})
onMounted(async () => {
  // Wait for the replace (it resets the title), but check even if the navigation fails.
  if (route.hash) await router.replace({ name: 'join' }).catch(() => {})
  await check()
})

const titles = {
  missing: () => 'Open your invite link again',
  valid: (team: string) => `Join ${team}`,
  invalid: () => "Invite link doesn't work",
  expired: () => 'Invite link expired',
  revoked: () => 'Invite link turned off',
}
// After the route's own title (set on navigation): reading the route re-runs this after the
// replace above, so the router's title reset can't win.
watchEffect(() => {
  void route.fullPath
  const p = preview.value
  if (!p && !missing.value) return
  const title = !p
    ? titles.missing()
    : p.status === 'valid'
      ? titles.valid(p.teamName)
      : titles[p.status]()
  document.title = `${title} · MagicTracking`
})
</script>

<template>
  <AuthLayout>
    <template v-if="missing">
      <div class="mt-auth__intro">
        <h1 class="mt-page-title">Open your invite link again</h1>
        <p>
          For your security, the invite isn't kept on this page. Open the link from the message you
          were sent.
        </p>
      </div>
      <RouterLink class="mt-button mt-button--tertiary" :to="{ name: 'login' }"
        >Already on the team? Sign in</RouterLink
      >
    </template>

    <template v-else-if="preview?.status === 'valid'">
      <div class="mt-auth__intro">
        <h1 ref="heading" tabindex="-1" class="mt-page-title">Join {{ preview.teamName }}</h1>
        <p>
          You've been invited to log matches with {{ preview.teamName }}. Sign in to join as a
          member.
        </p>
      </div>
      <!-- shortcut: signing in here doesn't redeem the invite yet; redemption (POST /join) is M8. -->
      <ProviderButtons callback-url="/" />
      <AlertBox tone="info" title="Pick one and stick with it"
        >Google and Discord make separate accounts, and they can't be joined later. Choose the one
        you'll use every time.</AlertBox
      >
    </template>

    <template v-else-if="preview">
      <div class="mt-auth__intro">
        <template v-if="preview.status === 'expired'">
          <h1 ref="heading" tabindex="-1" class="mt-page-title">This invite link has expired</h1>
          <p>Ask the teammate who sent it for a new link.</p>
        </template>
        <template v-else-if="preview.status === 'revoked'">
          <h1 ref="heading" tabindex="-1" class="mt-page-title">This invite link was turned off</h1>
          <p>Whoever made it has stopped it working. Ask a teammate for a new link.</p>
        </template>
        <template v-else>
          <h1 ref="heading" tabindex="-1" class="mt-page-title">This invite link doesn't work</h1>
          <p>
            Check that you opened the whole link. If it still doesn't work, ask a teammate for a new
            one.
          </p>
        </template>
      </div>
      <RouterLink class="mt-button mt-button--tertiary" :to="{ name: 'login' }"
        >Already on the team? Sign in</RouterLink
      >
    </template>

    <template v-else-if="failed">
      <div class="mt-auth__intro">
        <h1 class="mt-page-title">Join your team</h1>
      </div>
      <AlertBox tone="danger" title="Couldn't check this invite link">
        Check your connection, then try again.
      </AlertBox>
      <button type="button" class="mt-button mt-button--primary mt-button--block" @click="retry">
        Try again
      </button>
    </template>

    <div v-else class="mt-auth__status" role="status">
      <span class="mt-spinner mt-spinner--lg" aria-hidden="true"></span>
      <h1 class="mt-page-title">Checking your invite…</h1>
    </div>
  </AuthLayout>
</template>

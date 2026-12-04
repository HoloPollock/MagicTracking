<script setup lang="ts">
import { onMounted, ref, shallowRef, watchEffect } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  INVITE_TOKEN_MAX,
  INVITE_TOKEN_PATTERN,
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
const token = typeof route.params.token === 'string' ? route.params.token : ''
const preview = shallowRef<InvitePreviewResponse | null>(null)
const failed = ref(false)

async function check() {
  failed.value = false
  // A missing, overlong or malformed token can't be valid, so there's nothing to ask (#109).
  if (!token || token.length > INVITE_TOKEN_MAX || !INVITE_TOKEN_PATTERN.test(token)) {
    preview.value = { status: 'invalid' }
    return
  }
  try {
    preview.value = await apiRequest('/invites/preview', {
      method: 'POST',
      body: { token },
      schema: invitePreviewResponseSchema,
      timeoutMs: 10_000,
    })
  } catch {
    failed.value = true
  }
}
onMounted(async () => {
  if (route.params.token) await router.replace({ name: 'join' })
  await check()
})

const titles = {
  valid: (team: string) => `Join ${team}`,
  invalid: () => "Invite link doesn't work",
  expired: () => 'Invite link expired',
  revoked: () => 'Invite link turned off',
}
// After the route's own title (set on navigation), so the replace above can't overwrite it.
watchEffect(() => {
  const p = preview.value
  if (!p) return
  const title = p.status === 'valid' ? titles.valid(p.teamName) : titles[p.status]()
  document.title = `${title} · MagicTracking`
})
</script>

<template>
  <AuthLayout>
    <template v-if="preview?.status === 'valid'">
      <div class="mt-auth__intro">
        <h1 class="mt-page-title">Join {{ preview.teamName }}</h1>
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
          <h1 class="mt-page-title">This invite link has expired</h1>
          <p>Ask the teammate who sent it for a new link.</p>
        </template>
        <template v-else-if="preview.status === 'revoked'">
          <h1 class="mt-page-title">This invite link was turned off</h1>
          <p>Whoever made it has stopped it working. Ask a teammate for a new link.</p>
        </template>
        <template v-else>
          <h1 class="mt-page-title">This invite link doesn't work</h1>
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
      <button type="button" class="mt-button mt-button--primary mt-button--block" @click="check">
        Try again
      </button>
    </template>

    <div v-else class="mt-auth__status" role="status">
      <span class="mt-spinner mt-spinner--lg" aria-hidden="true"></span>
      <h1 class="mt-page-title">Checking your invite…</h1>
    </div>
  </AuthLayout>
</template>

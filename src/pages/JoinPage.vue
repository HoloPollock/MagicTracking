<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watchEffect } from 'vue'
import { onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import {
  invitePreviewResponseSchema,
  joinResponseSchema,
  type InvitePreviewResponse,
  type JoinRequest,
} from '../../shared/contracts/access'
import AlertBox from '../components/AlertBox.vue'
import AuthLayout from '../components/AuthLayout.vue'
import ProviderButtons from '../components/ProviderButtons.vue'
import { clearPrivateState, loadSession, signOut } from '../composables/useSession'
import { welcomeTeam } from '../composables/useWelcome'
import { ApiError, apiRequest } from '../lib/api'
import { rememberJoining, takeJoining } from '../lib/auth'

const route = useRoute()
const router = useRouter()

/**
 * The raw token lives only in this component's memory: it's read once, removed from the visible
 * URL, and sent in a POST body, never rendered or logged (FRONTEND_ARCHITECTURE §7).
 */
let token = route.hash.slice(1)
const preview = shallowRef<InvitePreviewResponse | null>(null)
const failed = ref(false)
/** The team named on "Joining <team>…" when this page is the provider's callback. */
const joiningTeam = takeJoining() // read once either way: a new link replaces an old sign-in
const returning = ref(token ? null : joiningTeam)
/** No token: a reload after it left the URL, or a bare /join. The link itself may be fine. */
const missing = ref(!token && !returning.value)
/** Signed in without team access: one "Join team" button instead of the provider buttons. */
const signedIn = ref(false)
const joining = ref(false)
const joinFailed = ref(false)
let lastJoin: JoinRequest = {}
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
    if (preview.value.status === 'valid') await whoIsHere()
  } catch {
    if (!request.signal.aborted) failed.value = true
  } finally {
    request = null
  }
}
/** A member goes straight to the logger with no message; anyone else signs in or joins here. */
async function whoIsHere() {
  const session = await loadSession()
  if (session === 'ready') {
    token = ''
    await router.replace('/')
    return
  }
  if (session === 'failed') {
    // Can't tell who this is, so neither sign-in nor Join would be right: offer Try again.
    preview.value = null
    failed.value = true
    return
  }
  signedIn.value = session === 'no-access'
}

/**
 * `POST /join`: an empty body after sign-in (the server's join-state cookie names the invite), or
 * the token when already signed in. The server decides the outcome; nothing is assumed here.
 */
async function join(body: JoinRequest) {
  if (joining.value) return
  joining.value = true
  joinFailed.value = false
  lastJoin = body
  try {
    const result = await apiRequest('/join', {
      method: 'POST',
      body,
      schema: joinResponseSchema,
      timeoutMs: 15_000,
    })
    token = ''
    lastJoin = {}
    if (result.outcome === 'joined' || result.outcome === 'already_member') {
      clearPrivateState('no-access') // membership changed: the next page re-runs the bootstrap
      if (result.outcome === 'joined') welcomeTeam.value = result.teamName
      await router.replace('/')
    } else if (result.outcome === 'access_removed') {
      await router.replace({ name: 'access-required' }) // only an admin can restore it
    } else {
      await show({ status: result.outcome })
    }
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    if (error.status === 0 || error.status >= 500) {
      joinFailed.value = true // only a lost connection or a server fault is worth retrying
      joining.value = false
      await nextTick()
      heading.value?.focus()
    } else if (error.code === 'unauthenticated') {
      returning.value = null // the sign-in didn't complete: the link has to be opened again
      missing.value = true
      await nextTick()
      heading.value?.focus()
    } else if (error.code === 'access_removed' || error.code === 'forbidden') {
      clearPrivateState('no-access')
      await router.replace({ name: 'access-required' })
    } else {
      await show({ status: 'invalid' }) // e.g. a 422 for a malformed token
    }
  } finally {
    joining.value = false
  }
}
/** Swaps to an outcome screen and moves focus to its heading, as the spinner or button is gone. */
async function show(outcome: Exclude<InvitePreviewResponse, { status: 'valid' }>) {
  returning.value = null
  preview.value = outcome
  await nextTick()
  heading.value?.focus()
}
async function onSignOut() {
  await signOut()
  signedIn.value = false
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
  takeJoining()
  missing.value = !token
  preview.value = null
  failed.value = false
  returning.value = null
  joinFailed.value = false
  void nextTick(check)
  return { name: 'join', replace: true }
})
onMounted(async () => {
  // Wait for the replace (it resets the title), but check even if the navigation fails.
  if (route.hash) await router.replace({ name: 'join' }).catch(() => {})
  if (returning.value) await join({})
  else await check()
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
  if (returning.value) {
    document.title = `${titles.valid(returning.value)} · MagicTracking`
    return
  }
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
        <h1 ref="heading" tabindex="-1" class="mt-page-title">Open your invite link again</h1>
        <p>
          For your security, the invite isn't kept on this page. Open the link from the message you
          were sent.
        </p>
      </div>
      <RouterLink class="mt-button mt-button--tertiary" :to="{ name: 'login' }"
        >Already on the team? Sign in</RouterLink
      >
    </template>

    <template v-else-if="returning && joinFailed">
      <div class="mt-auth__intro">
        <h1 ref="heading" tabindex="-1" class="mt-page-title">Join {{ returning }}</h1>
      </div>
      <AlertBox tone="danger" title="Couldn't join the team">
        Check your connection, then try again.
      </AlertBox>
      <button
        type="button"
        class="mt-button mt-button--primary mt-button--block"
        @click="join(lastJoin)"
      >
        Try again
      </button>
    </template>

    <div v-else-if="returning" class="mt-auth__status" role="status">
      <span class="mt-spinner mt-spinner--lg" aria-hidden="true"></span>
      <h1 class="mt-page-title">Joining {{ returning }}…</h1>
      <p class="mt-help">This takes a moment.</p>
    </div>

    <template v-else-if="preview?.status === 'valid' && signedIn">
      <div class="mt-auth__intro">
        <h1 ref="heading" tabindex="-1" class="mt-page-title">Join {{ preview.teamName }}</h1>
        <p>You've been invited to log matches with {{ preview.teamName }} as a member.</p>
      </div>
      <AlertBox v-if="joinFailed" tone="danger" title="Couldn't join the team">
        Check your connection, then try again.
      </AlertBox>
      <button
        type="button"
        class="mt-button mt-button--primary mt-button--block"
        :aria-disabled="joining || undefined"
        :aria-busy="joining || undefined"
        @click="join(joinFailed ? lastJoin : { token })"
      >
        <span v-if="joining" class="mt-spinner" aria-hidden="true"></span>
        {{ joining ? 'Joining…' : joinFailed ? 'Try again' : 'Join team' }}
      </button>
      <button type="button" class="mt-button mt-button--tertiary" @click="onSignOut">
        Not you? Sign out
      </button>
    </template>

    <template v-else-if="preview?.status === 'valid'">
      <div class="mt-auth__intro">
        <h1 ref="heading" tabindex="-1" class="mt-page-title">Join {{ preview.teamName }}</h1>
        <p>
          You've been invited to log matches with {{ preview.teamName }}. Sign in to join as a
          member.
        </p>
      </div>
      <!-- Back from the provider, this page redeems the invite from the server's join-state cookie. -->
      <ProviderButtons callback-url="/join" @started="rememberJoining(preview.teamName)" />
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

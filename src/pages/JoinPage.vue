<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watchEffect } from 'vue'
import {
  onBeforeRouteLeave,
  onBeforeRouteUpdate,
  useRoute,
  useRouter,
  type RouteLocationNormalized,
} from 'vue-router'
import {
  invitePreviewResponseSchema,
  joinResponseSchema,
  type InvitePreviewResponse,
} from '../../shared/contracts/access'
import AlertBox from '../components/AlertBox.vue'
import AuthLayout from '../components/AuthLayout.vue'
import NameField from '../components/NameField.vue'
import ProviderButtons from '../components/ProviderButtons.vue'
import SigningOut from '../components/SigningOut.vue'
import {
  clearPrivateState,
  hideSigningOut,
  loadTeams,
  signOutFromPage,
  signOutPending,
  useSession,
} from '../composables/useSession'
import { signInPage, useSignOut } from '../composables/useSignOut'
import { welcomeTeam } from '../composables/useWelcome'
import { ApiError, apiRequest } from '../lib/api'
import { rememberJoining, takeJoining } from '../lib/auth'
import { memberNameError } from '../lib/memberName'
import { fieldErrorText } from '../lib/errorText'

/** `#main` is the skip link, not an invite. */
const tokenIn = (hash: string) => (hash === '#main' ? '' : hash.slice(1))

const route = useRoute()
const router = useRouter()
const { leave } = useSignOut()
const { signingOutShown } = useSession()

/**
 * The raw token lives only in this component's memory: it's read once, removed from the visible
 * URL, and sent in a POST body, never rendered or logged (FRONTEND_ARCHITECTURE §7).
 */
let token = tokenIn(route.hash)
const preview = shallowRef<InvitePreviewResponse | null>(null)
const failed = ref(false)
/** The team named on "Joining <team>…" when this page is the provider's callback. */
const joiningTeam = takeJoining() // read once either way: a new link replaces an old sign-in
const returning = ref(token ? null : joiningTeam)
/** No token: a reload after it left the URL, or a bare /join. The link itself may be fine. */
const missing = ref(!token && !returning.value)
/** Signed in without team access: the name field and "Join team" instead of the provider buttons. */
const signedIn = ref(false)
/** The team the join form names: from the preview, or remembered across the provider round trip. */
const formTeam = computed(() =>
  !signedIn.value
    ? null
    : (returning.value ?? (preview.value?.status === 'valid' ? preview.value.teamName : null)),
)
const name = ref('')
const nameError = ref<string | null>(null)
const nameField = ref<InstanceType<typeof NameField> | null>(null)
const joining = ref(false)
const joinFailed = ref(false)
const heading = ref<HTMLHeadingElement | null>(null)
const joinButton = ref<HTMLButtonElement | null>(null)
let request: AbortController | null = null
let linksOpened = 0
const signOutFailed = ref(false)
let signingOut: ReturnType<typeof signOutFromPage> | undefined
let unmounted = false
let leavingFor: RouteLocationNormalized | null = null
onBeforeRouteLeave((to) => void (leavingFor = to))
const stayed = (to: RouteLocationNormalized) => {
  if (leavingFor === to) leavingFor = null
}
const stopWatching = [
  router.afterEach((to, _from, failure) => void (failure && stayed(to))),
  router.onError((_error, to) => stayed(to)),
]
onBeforeUnmount(() => {
  for (const stop of stopWatching) stop()
  unmounted = true
  request?.abort()
})

/** The server answers `invalid` for a short or malformed token, so there's no pre-check here. */
const askPreview = (signal: AbortSignal) =>
  apiRequest('/invites/preview', {
    method: 'POST',
    body: { token },
    schema: invitePreviewResponseSchema,
    signal,
    timeoutMs: 10_000,
  })
async function check() {
  if (missing.value || request || unmounted) return
  failed.value = false
  const mine = (request = new AbortController())
  try {
    const answer = await askPreview(mine.signal)
    if (answer.status !== 'valid' || (await whoIsHere())) preview.value = answer
  } catch {
    if (!mine.signal.aborted) failed.value = true
  } finally {
    if (request === mine) request = null
  }
}
async function pointJoinCookieAtThisInvite() {
  const mine = (request = new AbortController())
  try {
    const answer = await askPreview(mine.signal)
    if (leavingFor) throw new Error('Leaving the page')
    if (answer.status === 'valid') rememberJoining(answer.teamName)
    else await show(answer)
    return answer.status === 'valid'
  } finally {
    if (request === mine) request = null
  }
}
/**
 * A member goes straight to the logger with no message; anyone else signs in or joins here. Back
 * from the provider, a signed-in non-member gets the join form, so nobody already on the team is
 * asked for a name (mockup 17).
 */
async function whoIsHere() {
  const link = linksOpened
  const session = await loadTeams().then(
    (teams) => (teams.length ? 'ready' : 'no-access'),
    (error: unknown) =>
      error instanceof ApiError && error.code === 'unauthenticated' ? 'unauthenticated' : 'failed',
  )
  if (link !== linksOpened) return false
  if (unmounted) return false // left while the teams loaded: no redirect off the page the user chose
  if (session === 'ready') {
    token = ''
    await router.replace('/')
    return false
  }
  if (session === 'failed') {
    // Can't tell who this is, so neither sign-in nor Join would be right: offer Try again.
    failed.value = true
    return false
  }
  if (session === 'unauthenticated' && returning.value) {
    returning.value = null // the sign-in didn't complete: the link has to be opened again
    missing.value = true
    return false
  }
  signedIn.value = session === 'no-access'
  return true
}

async function showNameError(message: string) {
  nameError.value = message
  await nextTick()
  nameField.value?.focus()
}
/**
 * `POST /join` with the trimmed name, plus the token when it's still in memory. Back from the
 * provider there is none: the server's join-state cookie names the invite. The server decides
 * the outcome; nothing is assumed here.
 */
async function join() {
  if (joining.value || signOutPending()) return
  const problem = memberNameError(name.value)
  if (problem) return showNameError(problem)
  nameError.value = null
  joinFailed.value = false
  joinButton.value?.focus() // the field goes inert while joining (mockup 17)
  joining.value = true
  const link = linksOpened
  const stopFollowing = router.beforeEach((to) => void (leavingFor = to))
  try {
    const result = await apiRequest('/join', {
      method: 'POST',
      body: { ...(token && { token }), displayName: name.value.trim() },
      schema: joinResponseSchema,
      timeoutMs: 15_000,
    })
    const { outcome } = result
    const member = outcome === 'joined' || outcome === 'already_member'
    const toldNoTeam = leavingFor?.name === 'access-required'
    if (leavingFor && !(member && toldNoTeam)) return
    if (member) clearPrivateState('no-access') // the next page re-runs the bootstrap
    if (link !== linksOpened && !toldNoTeam) return
    token = ''
    if (member) {
      if (result.outcome === 'joined') welcomeTeam.value = result.teamName
      await router.replace('/')
    } else if (outcome === 'access_removed') {
      await router.replace({ name: 'access-required' }) // only an admin can restore it
    } else {
      await show({ status: outcome })
    }
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    if (leavingFor || link !== linksOpened) return
    const serverProblem = error.fieldErrors?.displayName?.[0]
    if (serverProblem) {
      joining.value = false // un-inert the field before focusing it
      await showNameError(memberNameError(name.value) ?? fieldErrorText(serverProblem))
    } else if (error.status === 0 || error.status >= 500) {
      joinFailed.value = true // only a lost connection or a server fault is worth retrying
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
    stopFollowing()
    if (link === linksOpened) joining.value = false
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
  if (joining.value || signOutPending()) return
  const link = linksOpened
  const failure = await (signingOut = signOutFromPage())
  signOutFailed.value = failure !== null
  if (unmounted || (failure && link === linksOpened)) return leave(failure)
  signedIn.value = false
  // Back from the provider there's no token to sign in with again: the link has to be reopened.
  if (returning.value) {
    returning.value = null
    missing.value = true
  }
  hideSigningOut()
  await nextTick()
  heading.value?.focus() // the button is gone
}

/** What was on screen (Try again, or another link) is gone, so focus goes to the new heading. */
async function recheck() {
  const link = linksOpened
  if (returning.value) {
    failed.value = false
    await whoIsHere()
  } else await check()
  if (link !== linksOpened) return
  await nextTick()
  heading.value?.focus()
}
/**
 * Another invite link opened in this tab changes only the hash, so the page stays mounted: read
 * the new token, drop it from the URL too, and check it instead of the old one.
 */
onBeforeRouteUpdate((to) => {
  leavingFor = null
  if (!to.hash || to.hash === '#main') return
  const stripped = { name: 'join', replace: true }
  if (joining.value && tokenIn(to.hash) === token) return stripped
  linksOpened++
  request?.abort()
  request = null
  token = tokenIn(to.hash)
  takeJoining()
  missing.value = !token
  preview.value = null
  failed.value = false
  returning.value = null
  joining.value = false
  joinFailed.value = false
  nameError.value = null
  void nextTick()
    .then(() => signingOut)
    .then(recheck)
  return stripped
})
onMounted(async () => {
  // Wait for the replace (it resets the title), but check even if the navigation fails.
  if (route.hash) await router.replace({ name: 'join' }).catch(() => {})
  if (unmounted) return // left mid-replace: no check or redirect on the page the user chose
  if (returning.value) await whoIsHere()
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
  if (signingOutShown.value) return
  const p = preview.value
  if (returning.value && !failed.value) {
    document.title = `${titles.valid(returning.value)} · MagicTracking`
    return
  }
  const title = !p
    ? missing.value
      ? titles.missing()
      : route.meta.title
    : p.status === 'valid'
      ? titles.valid(p.teamName)
      : titles[p.status]()
  document.title = `${title} · MagicTracking`
})
</script>

<template>
  <SigningOut v-if="signingOutShown" />
  <AuthLayout v-else>
    <template v-if="missing">
      <div class="mt-auth__intro">
        <h1 ref="heading" tabindex="-1" class="mt-page-title">Open your invite link again</h1>
        <p>
          For your security, the invite isn't kept on this page. Open the link from the message you
          were sent.
        </p>
      </div>
      <RouterLink class="mt-button mt-button--tertiary" :to="signInPage(signOutFailed)"
        >Already on the team? Sign in</RouterLink
      >
    </template>

    <template v-else-if="formTeam">
      <div class="mt-auth__intro">
        <h1 ref="heading" tabindex="-1" class="mt-page-title">Join {{ formTeam }}</h1>
        <p>You've been invited to log matches with {{ formTeam }} as a member.</p>
      </div>
      <form class="jn-form" novalidate :aria-busy="joining || undefined" @submit.prevent="join">
        <AlertBox v-if="joinFailed" tone="danger" :title="`Couldn't join ${formTeam}`">
          Your name is still here. Check your connection and try again.
        </AlertBox>
        <div class="jn-fields" :inert="joining || undefined">
          <NameField
            id="join-name"
            ref="nameField"
            v-model="name"
            :error="nameError"
            help="Teammates see this on matches and results. Up to 40 characters. You can change it later."
          />
        </div>
        <button
          ref="joinButton"
          type="submit"
          class="mt-button mt-button--primary mt-button--block"
          :aria-disabled="joining || undefined"
          :aria-busy="joining || undefined"
        >
          <span v-if="joining" class="mt-spinner" aria-hidden="true"></span>
          {{ joining ? `Joining ${formTeam}…` : joinFailed ? 'Try again' : 'Join team' }}
        </button>
        <button
          type="button"
          class="mt-button mt-button--tertiary"
          :aria-disabled="joining || undefined"
          @click="onSignOut"
        >
          Not you? Sign out
        </button>
      </form>
    </template>

    <template v-else-if="preview?.status === 'valid'">
      <div class="mt-auth__intro">
        <h1 ref="heading" tabindex="-1" class="mt-page-title">Join {{ preview.teamName }}</h1>
        <p>
          You've been invited to log matches with {{ preview.teamName }}. Sign in first, then choose
          the name your team will see.
        </p>
      </div>
      <!-- Back from the provider, this page redeems the invite from the server's join-state cookie. -->
      <ProviderButtons callback-url="/join" :before-sign-in="pointJoinCookieAtThisInvite" />
      <div class="mt-hint">
        <p class="mt-hint__title">Use the same sign-in every time</p>
        <p class="mt-help">
          Google and Discord make separate accounts, and they can't be joined later. Choose the one
          you'll use every time.
        </p>
      </div>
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
      <RouterLink class="mt-button mt-button--tertiary" :to="signInPage(signOutFailed)"
        >Already on the team? Sign in</RouterLink
      >
    </template>

    <template v-else-if="failed">
      <div class="mt-auth__intro">
        <h1 ref="heading" tabindex="-1" class="mt-page-title">Join your team</h1>
      </div>
      <AlertBox tone="danger" title="Couldn't check this invite link">
        Check your connection, then try again.
      </AlertBox>
      <button type="button" class="mt-button mt-button--primary mt-button--block" @click="recheck">
        Try again
      </button>
    </template>

    <div v-else class="mt-auth__status" role="status">
      <span class="mt-spinner mt-spinner--lg" aria-hidden="true"></span>
      <h1 class="mt-page-title">Checking your invite…</h1>
    </div>
  </AuthLayout>
</template>

<style scoped>
.jn-form {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-4);
}
.jn-fields[inert] {
  opacity: 0.6;
}
</style>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { signInErrorSchema } from '../../shared/contracts/access'
import AlertBox from '../components/AlertBox.vue'
import AuthLayout from '../components/AuthLayout.vue'
import ProviderButtons from '../components/ProviderButtons.vue'
import SignOutFailed from '../components/SignOutFailed.vue'
import { lastAttempt, providerLabels, type Provider } from '../lib/auth'
import { safeNextPath } from '../router/guards'

const route = useRoute()
const failed = ref(false)

/** `?error=` from the server after a failed OAuth sign-in; anything unknown is the generic one. */
const serverError = computed(() => {
  if (route.query.error === undefined) return null
  const parsed = signInErrorSchema.safeParse(route.query.error)
  return parsed.success ? parsed.data : 'sign_in_failed'
})
const conflict = computed(() => serverError.value === 'provider_conflict')
/** With two providers, the account's is the one this tab didn't just try (mockup 17). */
const tried = lastAttempt()
const accountProvider = computed<Provider | null>(() =>
  conflict.value && tried ? (tried === 'google' ? 'discord' : 'google') : null,
)
// The conflict alert is inserted after mount so screen readers announce it.
const mounted = ref(false)
onMounted(() => (mounted.value = true))
const signOutFailed = computed(() => route.query.signout === 'failed')
const quiet = computed(() => failed.value || serverError.value !== null || signOutFailed.value)
</script>

<template>
  <AuthLayout brand-heading>
    <template #lead>
      <p v-if="!quiet" class="mt-auth__lead">
        Log your matches and see how your team's decks are doing.
      </p>
    </template>
    <SignOutFailed v-if="signOutFailed" />
    <template v-else>
      <!-- The wordmark is the h1; this names the page's purpose for screen readers (owner, #334). -->
      <h2 class="mt-sr-only">Sign in</h2>
      <template v-if="conflict && mounted">
        <AlertBox
          v-if="accountProvider && tried"
          tone="danger"
          :title="`Your account uses ${providerLabels[accountProvider]}`"
        >
          You tried {{ providerLabels[tried] }}, but your MagicTracking account was made with
          {{ providerLabels[accountProvider] }}. Accounts aren't linked automatically. Continue with
          {{ providerLabels[accountProvider] }} to get to your matches.
        </AlertBox>
        <AlertBox v-else tone="danger" title="Your account uses the other sign-in option">
          Your MagicTracking account was made with the other option. Accounts aren't linked
          automatically. Continue with the one you used before to get to your matches.
        </AlertBox>
      </template>
      <ProviderButtons
        :callback-url="safeNextPath(route.query.next)"
        :primary="accountProvider"
        :failed-before="serverError === 'sign_in_failed'"
        @failed="failed = true"
      />
      <div v-if="!conflict" class="mt-hint">
        <p class="mt-hint__title">Always use the same one</p>
        <p class="mt-help">
          Google and Discord make separate accounts, and they can't be joined later. If you've
          signed in before, pick the one you used then.
        </p>
      </div>
      <p v-if="!quiet" class="mt-help">
        New to the team? Open the invite link a teammate sent you.
      </p>
    </template>
    <RouterLink class="mt-button mt-button--tertiary privacy-link" :to="{ name: 'privacy' }"
      >Privacy</RouterLink
    >
  </AuthLayout>
</template>

<style scoped>
.privacy-link {
  align-self: flex-start;
  padding-left: 0;
}
</style>

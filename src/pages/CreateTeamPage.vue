<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  createTeamRequestSchema,
  createTeamResponseSchema,
  CREATED_TEAMS_MAX,
  NEW_TEAM_NAME_MAX,
  type CreateTeamRequest,
} from '../../shared/contracts/teams'
import AlertBox from '../components/AlertBox.vue'
import AuthLayout from '../components/AuthLayout.vue'
import FieldError from '../components/FieldError.vue'
import NameField from '../components/NameField.vue'
import { LAST_TEAM_KEY, loadTeamList } from '../composables/useSession'
import { newTeam } from '../composables/useWelcome'
import { ApiError, apiRequest, mayHaveSaved } from '../lib/api'
import { errorText, fieldErrorText, SERVER_TEXT } from '../lib/errorText'
import { memberNameError } from '../lib/memberName'
import { localStore } from '../lib/storage'

/** `/teams/new` (mockup 441 `create*`): any signed-in user creates a team and becomes its admin. */
const router = useRouter()
const loading = ref(true)
const teamName = ref('')
const displayName = ref('')
const teamError = ref<string | null>(null)
const nameError = ref<string | null>(null)
const creating = ref(false)
const atLimit = ref(false)
const failure = ref<string | null>(null)
const teamInput = ref<HTMLInputElement | null>(null)
const nameField = ref<InstanceType<typeof NameField> | null>(null)
const createButton = ref<HTMLButtonElement | null>(null)
const limitTitle = ref<HTMLElement | null>(null)
/** Teams that can't be the one this page made; null until a list has loaded. */
let earlierTeams: string[] | null = null
let unanswered = false
let left = false
onUnmounted(() => (left = true))

onMounted(async () => {
  try {
    const { teams } = await loadTeamList()
    earlierTeams = teams.map((t) => t.teamId)
    // Your name in the last team you used here, else in your oldest one (mockup notes).
    const last = localStore.get(LAST_TEAM_KEY)
    displayName.value = (teams.find((t) => t.teamId === last) ?? teams[0])?.displayName ?? ''
  } catch (error) {
    if (error instanceof ApiError && error.code === 'unauthenticated') {
      return void (await router.replace({ name: 'login', query: { next: '/teams/new' } }))
    }
    // The form still works without the list; the server decides.
  }
  loading.value = false
})

/** The contract's team-name rule (trimmed, 1–40) in the mockup's words; null when it's fine. */
function teamNameError(value: string): string | null {
  const issue = createTeamRequestSchema.shape.name.safeParse(value).error?.issues[0]
  if (!issue) return null
  return issue.code === 'too_big'
    ? `Use ${NEW_TEAM_NAME_MAX} characters or fewer.`
    : 'Enter a team name.'
}

/** Shows field errors and focuses the first invalid field; false when there were none. */
async function showFieldErrors(team: string | null, name: string | null) {
  teamError.value = team
  nameError.value = name
  if (!team && !name) return false
  await nextTick()
  if (team) teamInput.value?.focus()
  else nameField.value?.focus()
  return true
}

async function createOnce(body: CreateTeamRequest) {
  if (unanswered) {
    const { teams } = await loadTeamList()
    if (left) return null
    const before = earlierTeams
    const made =
      before &&
      teams.find((t) => !before.includes(t.teamId) && t.role === 'admin' && t.name === body.name)
    if (made) return made
    earlierTeams ??= teams.map((t) => t.teamId)
  }
  return apiRequest('/teams', {
    method: 'POST',
    body,
    schema: createTeamResponseSchema,
    timeoutMs: 15_000,
  })
}

async function create() {
  if (creating.value) return
  if (await showFieldErrors(teamNameError(teamName.value), memberNameError(displayName.value)))
    return
  atLimit.value = false
  failure.value = null
  createButton.value?.focus() // the fields go inert while creating
  creating.value = true
  try {
    const team = await createOnce({
      name: teamName.value.trim(),
      displayName: displayName.value.trim(),
    })
    if (!team) return
    localStore.set(LAST_TEAM_KEY, team.teamId)
    newTeam.value = { teamId: team.teamId, name: team.name }
    await router.push({ name: 'logger', params: { teamId: team.teamId } })
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    if (mayHaveSaved(error)) unanswered = true
    creating.value = false // un-inert the fields before focusing one
    if (error.code === 'unauthenticated') {
      await router.push({ name: 'login', query: { next: '/teams/new' } })
    } else if (error.code === 'team_limit_reached') {
      atLimit.value = true
      await nextTick()
      limitTitle.value?.focus()
    } else {
      const field = (key: string) => {
        const problem = error.fieldErrors?.[key]?.[0]
        return problem ? fieldErrorText(problem) : null
      }
      if (await showFieldErrors(field('name'), field('displayName'))) return
      const notOurs = error.code === 'network_error' || error.code === 'rate_limited'
      failure.value = notOurs ? errorText(error) : SERVER_TEXT
    }
  } finally {
    creating.value = false
  }
}

/** Back to the page you came from (a team or the no-team page); a fresh tab goes to your team. */
function cancel() {
  if (creating.value) return
  if (router.options.history.state.back) router.back()
  else void router.push('/')
}
</script>

<template>
  <AuthLayout>
    <div v-if="loading" class="mt-auth__status" role="status">
      <span class="mt-spinner mt-spinner--lg" aria-hidden="true"></span>
      <p class="mt-help">Loading…</p>
    </div>
    <template v-else>
      <div class="mt-auth__intro">
        <h1 class="mt-page-title">Create a team</h1>
        <p>You'll be its admin. Once it's created, you can invite the people you play with.</p>
      </div>
      <div v-if="atLimit" class="mt-alert mt-alert--warning" role="alert">
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7.5v5.5M12 16.5v.01" />
        </svg>
        <div class="mt-alert__body">
          <span ref="limitTitle" class="mt-alert__title" tabindex="-1"
            >You already have {{ CREATED_TEAMS_MAX }} teams you created</span
          ><span
            >That's the most you can create at once. To create another, leave one of them first
            (Team, then Leave this team). Your entry is still here.</span
          >
        </div>
      </div>
      <AlertBox v-else-if="failure" tone="danger" title="Couldn't create the team"
        >Your entry is still here. {{ failure }}</AlertBox
      >
      <form class="ct-form" novalidate :aria-busy="creating || undefined" @submit.prevent="create">
        <div class="ct-fields" :inert="creating || undefined">
          <div class="mt-field ct-field">
            <label class="mt-label" for="team-name">Team name</label>
            <input
              id="team-name"
              ref="teamInput"
              v-model="teamName"
              class="mt-input ct-input"
              :class="{ 'mt-input--invalid': teamError }"
              name="teamName"
              type="text"
              autocomplete="off"
              spellcheck="false"
              :aria-invalid="teamError ? 'true' : undefined"
              :aria-describedby="teamError ? 'team-name-error team-name-help' : 'team-name-help'"
            />
            <FieldError v-if="teamError" id="team-name-error">{{ teamError }}</FieldError>
            <p id="team-name-help" class="mt-help">
              Members see this name when they switch teams. Up to 40 characters.
            </p>
          </div>
          <NameField
            id="team-display-name"
            ref="nameField"
            v-model="displayName"
            :error="nameError"
            help="Teammates see this on matches and results. Up to 40 characters. You can change it later."
          />
        </div>
        <button
          ref="createButton"
          class="mt-button mt-button--primary mt-button--block"
          :class="{ 'mt-button--pending': creating }"
          type="submit"
          :aria-disabled="creating || undefined"
          :aria-busy="creating || undefined"
        >
          <span v-if="creating" class="mt-spinner" aria-hidden="true"></span>
          {{ creating ? 'Creating team…' : failure ? 'Try again' : 'Create team' }}
        </button>
        <a
          class="mt-button mt-button--tertiary ct-cancel"
          href="/"
          :aria-disabled="creating || undefined"
          @click.prevent="cancel"
          >Cancel</a
        >
      </form>
    </template>
  </AuthLayout>
</template>

<style scoped>
/* From design/mockups/441-teams.html (.tt-form, .tt-fields). */
.ct-form,
.ct-fields,
.ct-field {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-4);
}
.ct-field {
  gap: var(--mt-space-2);
}
.ct-fields[inert] {
  opacity: 0.6;
}
.ct-input {
  padding-left: var(--mt-space-3);
}
.ct-cancel {
  align-self: center;
}
.mt-alert__title:focus {
  outline: none;
}
</style>

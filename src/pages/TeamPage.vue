<script setup lang="ts">
import { ROLE_LABEL } from '../lib/roles'
import { computed, nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import type { Role } from '../../shared/contracts/bootstrap'
import type { Invite, Member } from '../../shared/contracts/team'
import { useSession } from '../composables/useSession'
import { useFlag } from '../composables/useFlag'
import { useTeam, type TeamWriteResult } from '../composables/useTeam'
import { leftTeam } from '../composables/useWelcome'
import { copyText } from '../lib/clipboard'
import type { ApiError } from '../lib/api'
import { retryText } from '../lib/errorText'

const { bootstrap, status: session } = useSession()
const canInvite = () => bootstrap.value?.capabilities.canInvite ?? false
const isAdmin = computed(() => bootstrap.value?.capabilities.canManageMembers ?? false)
const team = useTeam(canInvite)
void team.load()
const multiTeam = useFlag('multiTeam')
const router = useRouter()

const ROLES: { value: Role; label: string; sub: string }[] = [
  { value: 'member', label: ROLE_LABEL.member, sub: 'Logs matches and manages their own decks.' },
  {
    value: 'team_sharer',
    label: ROLE_LABEL.team_sharer,
    sub: 'Also creates and revokes their own invite links.',
  },
  {
    value: 'admin',
    label: ROLE_LABEL.admin,
    sub: 'Also changes roles, removes members, revokes any link, and manages archetypes.',
  },
]
const ONLY_ADMIN =
  'Make another member an admin before you leave, so the team still has someone who can invite and manage members.'
const roleLabel = (role: Role) => ROLES.find((r) => r.value === role)!.label
/** The confirm button's label, idle and pending, per confirmation (mockup 95). */
const CONFIRM = {
  revoke: ['Revoke link', 'Revoking…'],
  remove: ['Remove from team', 'Removing…'],
  leave: ['Leave team', 'Leaving…'],
  leaveSole: ['Leave and delete team', 'Leaving…'],
} as const

// Dates in the viewer's locale, day and month only (mockup 95: "Expires 10 Dec").
const day = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' })
const date = (iso: string) => day.format(new Date(iso))

const active = computed(() => team.members.value.filter((m) => m.status === 'active'))
const former = computed(() => team.members.value.filter((m) => m.status === 'removed'))
const formerOpen = ref(false)
/** The only active admin while others are active can't leave (`last_admin`); they promote someone first. */
const onlyAdmin = computed(
  () =>
    isAdmin.value &&
    active.value.length > 1 &&
    active.value.filter((m) => m.role === 'admin').length === 1,
)

/** Admins revoke any link, team sharers their own (PRODUCT_DESIGN §4); the server checks too. */
const canRevoke = (i: Invite) =>
  isAdmin.value || i.creator.membershipId === bootstrap.value?.viewer.membershipId
const creatorName = (i: Invite) =>
  i.creator.membershipId === bootstrap.value?.viewer.membershipId ? 'You' : i.creator.displayName
function expiry(i: Invite) {
  if (i.status === 'revoked') return `Revoked ${date(i.revokedAt!)}`
  if (!i.expiresAt) return 'Never expires'
  return `${i.status === 'expired' ? 'Expired' : 'Expires'} ${date(i.expiresAt)}`
}

// ---- Sheets: one native dialog, whose content follows `sheet` (mockup 95).
type Sheet =
  | { kind: 'create'; expiresIn: 'seven_days' | 'never' }
  /** The link lives only here, so closing the sheet is the last of it. */
  | { kind: 'created'; link: string; label: string; copied: boolean }
  | { kind: 'revoke'; invite: Invite }
  | { kind: 'role'; member: Member; choice: Role }
  | { kind: 'remove'; member: Member }
  /** `sole`: the last active member, so leaving empties the team (MULTI_TEAM §5a). */
  | { kind: 'leave'; sole: boolean }
const sheet = ref<Sheet | null>(null)
const dialog = ref<HTMLDialogElement | null>(null)
const pending = ref(false)
const problem = ref<ApiError | 'last_admin' | null>(null)
const notice = ref<{ title: string; text: string } | null>(null)
let opener: HTMLElement | null = null

async function open(next: Sheet, event: Event) {
  opener = event.currentTarget as HTMLElement
  sheet.value = next
  problem.value = null
  notice.value = null
  dialog.value?.showModal()
  await nextTick()
  // Confirmations start on Cancel; the others on their first control.
  const first = ['revoke', 'remove', 'leave'].includes(next.kind) ? '[data-cancel]' : '[data-first]'
  dialog.value?.querySelector<HTMLElement>(first)?.focus()
}
function close() {
  if (pending.value) return
  dialog.value?.close()
  sheet.value = null
  ;(opener?.isConnected ? opener : document.getElementById('main'))?.focus()
}
/** A second Esc closes a native dialog even when cancel is prevented: reopen while saving. */
function onNativeClose() {
  if (!pending.value) {
    if (sheet.value) close()
    return
  }
  dialog.value?.showModal()
  // Not on Close, where the next Enter would dismiss a failure.
  dialog.value?.querySelector<HTMLElement>('[aria-busy]')?.focus()
}

async function run(write: () => Promise<TeamWriteResult>, done: () => void = close) {
  if (pending.value) return
  pending.value = true
  problem.value = null
  try {
    const result = await write()
    pending.value = false
    if (!result.ok) problem.value = result.lastAdmin ? 'last_admin' : result.error
    // A write that ended your own access has already left the page: no notice, no refocus.
    else if (session.value === 'ready') done()
  } finally {
    pending.value = false
  }
}

async function createLink() {
  const s = sheet.value
  if (s?.kind !== 'create' || pending.value) return
  pending.value = true
  problem.value = null
  const result = await team.createInvite(s.expiresIn).finally(() => (pending.value = false))
  if (!result.ok) return void (problem.value = result.error)
  const { expiresAt } = result.invite
  sheet.value = {
    kind: 'created',
    link: result.link,
    label: expiresAt ? `expires ${date(expiresAt)}` : 'never expires',
    copied: false,
  }
  await nextTick()
  dialog.value?.querySelector<HTMLElement>('[data-first]')?.focus()
}
async function copy() {
  const s = sheet.value
  if (s?.kind !== 'created') return
  try {
    await copyText(s.link)
    s.copied = true
  } catch {
    // The field stays selectable, so the link can still be copied by hand.
    dialog.value?.querySelector<HTMLInputElement>('input')?.select()
  }
}

function confirm() {
  const s = sheet.value
  if (s?.kind === 'revoke') return run(() => team.revokeInvite(s.invite))
  if (s?.kind === 'role') {
    // After a failed save the saved role is unknown, so even the original choice is sent.
    const roleKnown = !problem.value || problem.value === 'last_admin'
    if (roleKnown && s.choice === s.member.role) return close()
    return run(async () => {
      const result = await team.updateMember(s.member, { role: s.choice })
      if (!result.ok && result.lastAdmin) s.choice = s.member.role // the role stays as it was
      return result
    })
  }
  if (s?.kind === 'remove') {
    const name = s.member.displayName
    return run(
      () => team.updateMember(s.member, { status: 'removed' }),
      () => {
        close()
        notice.value = {
          title: `${name} was removed`,
          text: 'Their matches and decks stay in team results as a former member.',
        }
      },
    )
  }
  if (s?.kind === 'leave') {
    const name = bootstrap.value?.team.name ?? null
    return run(async () => {
      const result = await team.leave()
      // Another team's logger says so; with none left, the landing goes to the no-team page.
      if (result.ok) {
        leftTeam.value = name
        await router.replace('/').finally(() => {
          // Only a team's logger shows it; a failed landing ("Try again") must not keep it for later.
          if (session.value !== 'ready') leftTeam.value = null
        })
      } else if (result.lastAdmin) void team.load() // someone else left first: show the only-admin state
      return result
    })
  }
}
const restoreFailed = ref<{ member: Member; error: ApiError } | null>(null)
const restoring = ref(false)
async function restore(m: Member) {
  if (restoring.value) return
  restoring.value = true
  notice.value = null
  try {
    const result = await team.updateMember(m, { status: 'active' })
    restoreFailed.value = result.ok ? null : { member: m, error: result.error }
  } finally {
    restoring.value = false
  }
  await nextTick()
  if (!restoreFailed.value) focusAfterRestore()
}
/** A restored member leaves the former list, taking the focused button with it. */
const focusAfterRestore = () =>
  (
    document.querySelector<HTMLElement>('[aria-controls="tm-former"]') ??
    document.getElementById('tm-members')
  )?.focus()
// A restore can save without its answer arriving; the refreshed list then shows the member active.
watch(active, async (list) => {
  const id = restoreFailed.value?.member.membershipId
  if (!list.some((m) => m.membershipId === id)) return
  restoreFailed.value = null
  const focused = document.activeElement
  await nextTick()
  if (!focused?.isConnected) focusAfterRestore()
})

/** The role listbox: arrows move the choice (selection follows focus). */
function onRoleKey(event: KeyboardEvent) {
  const s = sheet.value
  if (s?.kind !== 'role') return
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key]
  if (!step) return
  event.preventDefault()
  const at = ROLES.findIndex((r) => r.value === s.choice)
  s.choice = ROLES[(at + step + ROLES.length) % ROLES.length]!.value
}

const sheetTitle = computed(() => {
  const s = sheet.value
  if (!s) return ''
  if (s.kind === 'create') return 'Create invite link'
  if (s.kind === 'created') return 'Invite link created'
  if (s.kind === 'revoke') return 'Revoke this invite link?'
  if (s.kind === 'role') return `Role for ${s.member.displayName}${s.member.isSelf ? ' (you)' : ''}`
  if (s.kind === 'leave') return `Leave ${bootstrap.value?.team.name}?`
  return `Remove ${s.member.displayName} from the team?`
})
const confirmation = computed(() => ['revoke', 'remove', 'leave'].includes(sheet.value?.kind ?? ''))
const toMembers = () => document.getElementById('tm-members')?.focus()
</script>

<template>
  <div class="tm-page">
    <div
      v-if="team.status.value === 'loading'"
      class="tm-stack"
      role="status"
      aria-busy="true"
      aria-label="Loading team"
    >
      <span class="mt-skeleton tm-skel-title"></span>
      <span v-for="n in 4" :key="n" class="mt-skeleton tm-skel-row"></span>
    </div>

    <template v-else-if="team.status.value === 'failed'">
      <h1 class="mt-page-title">{{ bootstrap?.team.name }}</h1>
      <div class="mt-alert mt-alert--danger" role="alert">
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7.5v5.5M12 16.5v.01" />
        </svg>
        <div class="mt-alert__body">
          <span class="mt-alert__title">Couldn't load the team</span>
          <span>Check your connection, then try again.</span>
        </div>
      </div>
      <button
        class="mt-button mt-button--primary mt-button--block"
        type="button"
        @click="team.load"
      >
        Try again
      </button>
    </template>

    <template v-else>
      <h1 class="mt-page-title">{{ bootstrap?.team.name }}</h1>
      <div class="tm-live" role="status">
        <div v-if="notice" class="mt-alert mt-alert--success">
          <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 12.5 9.5 18 20 6.5" />
          </svg>
          <div class="mt-alert__body">
            <span class="mt-alert__title">{{ notice.title }}</span><span>{{ notice.text }}</span>
          </div>
        </div>
      </div>
      <div v-if="restoreFailed" class="mt-alert mt-alert--danger" role="alert">
        <div class="mt-alert__body">
          <span class="mt-alert__title">Couldn't restore access</span
          ><span>{{ retryText(restoreFailed.error) }}</span>
        </div>
      </div>
      <p v-if="!canInvite()" class="mt-help">
        Only team sharers and admins can invite people. Ask an admin to make you a team sharer.
      </p>
      <p v-else-if="!isAdmin" class="mt-help">
        You can invite people. Only admins change roles or remove members.
      </p>

      <section class="tm-section" aria-labelledby="tm-members">
        <h2 id="tm-members" tabindex="-1">
          Members <span class="mt-help">· {{ active.length }} active</span>
        </h2>
        <ul class="tm-list">
          <li
            v-for="m in active"
            :key="m.membershipId"
            class="mt-deck-picker mt-deck-picker--static tm-row"
          >
            <span class="mt-deck-picker__body"
              ><span class="mt-deck-picker__name"
                >{{ m.displayName }}<span v-if="m.isSelf" class="mt-help"> (you)</span></span
              >
              <span class="mt-deck-picker__meta"
                ><span class="mt-badge">{{ roleLabel(m.role) }}</span></span
              ></span
            ><span v-if="isAdmin" class="tm-row-actions">
              <button
                class="mt-button mt-button--tertiary"
                type="button"
                aria-haspopup="dialog"
                :aria-label="`Change role for ${m.displayName}`"
                @click="open({ kind: 'role', member: m, choice: m.role }, $event)"
              >
                Change role
              </button>
              <button
                class="mt-button mt-button--tertiary"
                type="button"
                aria-haspopup="dialog"
                :aria-label="`Remove ${m.displayName} from the team`"
                @click="open({ kind: 'remove', member: m }, $event)"
              >
                Remove
              </button>
            </span>
          </li>
        </ul>
        <template v-if="former.length">
          <button
            class="mt-disclosure"
            type="button"
            :aria-expanded="formerOpen"
            aria-controls="tm-former"
            @click="formerOpen = !formerOpen"
          >
            <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
              <path :d="formerOpen ? 'm6 15 6-6 6 6' : 'm6 9 6 6 6-6'" /></svg
            >Former members <span class="mt-help">({{ former.length }})</span>
          </button>
          <div v-show="formerOpen" id="tm-former" class="tm-section">
            <p class="mt-help">
              Their decks and matches stay in team results, marked “Former member”.
            </p>
            <ul class="tm-list">
              <li
                v-for="m in former"
                :key="m.membershipId"
                class="mt-deck-picker mt-deck-picker--static tm-row"
              >
                <span class="mt-deck-picker__body"
                  ><span class="mt-deck-picker__name">{{ m.displayName }}</span>
                  <span class="mt-deck-picker__meta"
                    ><span class="mt-badge">Former member</span>
                    <template v-if="m.removedAt">Removed {{ date(m.removedAt) }}</template></span
                  ></span
                ><button
                  v-if="isAdmin"
                  class="mt-button mt-button--tertiary"
                  type="button"
                  :aria-label="`Restore access for ${m.displayName}`"
                  :aria-busy="restoring || undefined"
                  @click="restore(m)"
                >
                  Restore access
                </button>
              </li>
            </ul>
          </div>
        </template>
      </section>

      <section v-if="canInvite()" class="tm-section" aria-labelledby="tm-invites">
        <div class="tm-head">
          <h2 id="tm-invites">
            Invite links
            <span class="mt-help"
              >· {{ isAdmin ? 'All links on the team' : 'Links you created' }}</span
            >
          </h2>
          <button
            class="mt-button mt-button--primary"
            type="button"
            aria-haspopup="dialog"
            @click="open({ kind: 'create', expiresIn: 'seven_days' }, $event)"
          >
            <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 5v14M5 12h14" /></svg
            >Create invite link
          </button>
        </div>
        <p class="mt-help">
          Anyone with an active link can join as a member. Links can be used more than once.
        </p>
        <ul v-if="team.invites.value.length" class="tm-list">
          <li
            v-for="i in team.invites.value"
            :key="i.id"
            class="mt-deck-picker mt-deck-picker--static tm-row"
          >
            <span class="mt-deck-picker__body"
              ><span class="mt-deck-picker__name">Invite link</span>
              <span class="mt-deck-picker__meta"
                >Created by {{ creatorName(i) }} · {{ expiry(i) }}</span
              ></span
            ><button
              v-if="i.status === 'active' && canRevoke(i)"
              class="mt-button mt-button--tertiary"
              type="button"
              aria-haspopup="dialog"
              :aria-label="`Revoke invite link created by ${creatorName(i)}, ${expiry(i)}`"
              @click="open({ kind: 'revoke', invite: i }, $event)"
            >
              Revoke
            </button>
          </li>
        </ul>
        <div v-else class="mt-alert mt-alert--info">
          <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="9" cy="8" r="3.5" />
            <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
            <path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6" />
          </svg>
          <div class="mt-alert__body">
            <span class="mt-alert__title">No invite links yet</span
            ><span>Create a link and send it to a teammate through any chat app.</span>
          </div>
        </div>
      </section>

      <section v-if="multiTeam" class="tm-section" aria-labelledby="tm-leave">
        <h2 id="tm-leave">Leave this team</h2>
        <template v-if="onlyAdmin">
          <div class="mt-alert mt-alert--info">
            <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
              <rect x="5" y="11" width="14" height="10" rx="2" />
              <path d="M8 11V8a4 4 0 0 1 8 0v3" />
            </svg>
            <div class="mt-alert__body">
              <span class="mt-alert__title">You're the only admin</span
              ><span>{{ ONLY_ADMIN }}</span>
            </div>
          </div>
          <!-- Admins promote someone in the member list above; nothing else can lift the block. -->
          <button class="mt-button mt-button--secondary" type="button" @click="toMembers">
            Manage members
          </button>
        </template>
        <template v-else>
          <p class="mt-help">
            You'll stop seeing this team's matches and results. Your matches stay in its results.
          </p>
          <button
            class="mt-button mt-button--danger tm-leave"
            type="button"
            aria-haspopup="dialog"
            @click="open({ kind: 'leave', sole: active.length === 1 }, $event)"
          >
            Leave team
          </button>
        </template>
      </section>
    </template>

    <dialog
      ref="dialog"
      class="mt-sheet tm-sheet"
      :role="confirmation ? 'alertdialog' : undefined"
      aria-labelledby="tm-sheet-title"
      :aria-describedby="confirmation ? 'tm-sheet-desc' : undefined"
      @cancel.prevent="close"
      @close="onNativeClose"
    >
      <template v-if="sheet">
        <div class="mt-sheet__header">
          <h2 id="tm-sheet-title" class="mt-sheet__title">{{ sheetTitle }}</h2>
          <button
            v-if="!confirmation"
            class="mt-icon-button"
            type="button"
            aria-label="Close"
            :aria-disabled="pending || undefined"
            @click="close"
          >
            <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        <div class="tm-form">
          <div
            v-if="problem === 'last_admin' && sheet.kind === 'leave'"
            id="tm-sheet-desc"
            class="mt-alert mt-alert--info"
            role="alert"
          >
            <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
              <rect x="5" y="11" width="14" height="10" rx="2" />
              <path d="M8 11V8a4 4 0 0 1 8 0v3" />
            </svg>
            <div class="mt-alert__body">
              <span class="mt-alert__title">You're the only admin</span
              ><span>{{ ONLY_ADMIN }}</span>
            </div>
          </div>
          <div v-else-if="problem === 'last_admin'" class="mt-alert mt-alert--danger" role="alert">
            <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7.5v5.5M12 16.5v.01" />
            </svg>
            <div class="mt-alert__body">
              <span class="mt-alert__title">You're the only admin</span
              ><span>Make someone else an admin first, so the team always has one.</span>
            </div>
          </div>
          <div v-else-if="problem" class="mt-alert mt-alert--danger" role="alert">
            <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7.5v5.5M12 16.5v.01" />
            </svg>
            <div class="mt-alert__body">
              <span class="mt-alert__title">Couldn't save the change</span
              ><span>{{ retryText(problem) }}</span>
            </div>
          </div>

          <template v-if="sheet.kind === 'create'">
            <div class="mt-field">
              <span id="tm-expiry" class="mt-label">Link expires</span>
              <div class="mt-segmented" role="radiogroup" aria-labelledby="tm-expiry">
                <button
                  v-for="(o, n) in [
                    { value: 'seven_days', label: 'In 7 days' },
                    { value: 'never', label: 'Never' },
                  ] as const"
                  :key="o.value"
                  class="mt-segmented__option"
                  type="button"
                  role="radio"
                  :data-first="n === 0 || undefined"
                  :aria-checked="sheet.expiresIn === o.value"
                  @click="sheet.expiresIn = o.value"
                >
                  {{ o.label }}
                </button>
              </div>
              <p class="mt-help">
                New people join as members. An admin can change their role later.
              </p>
            </div>
            <button
              class="mt-button mt-button--primary mt-button--block"
              type="button"
              :aria-busy="pending || undefined"
              @click="createLink"
            >
              {{ pending ? 'Creating…' : 'Create link' }}
            </button>
          </template>

          <template v-else-if="sheet.kind === 'created'">
            <div class="mt-alert mt-alert--warning" role="status">
              <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7.5v5.5M12 16.5v.01" />
              </svg>
              <div class="mt-alert__body">
                <span class="mt-alert__title">Copy it now</span
                ><span
                  >For security, this link is shown only once. If you lose it, create a new
                  one.</span
                >
              </div>
            </div>
            <div class="mt-field">
              <label class="mt-label" for="tm-link">Invite link · {{ sheet.label }}</label>
              <input id="tm-link" class="mt-input tm-link" readonly :value="sheet.link" />
            </div>
            <button
              class="mt-button mt-button--primary mt-button--block"
              type="button"
              data-first
              @click="copy"
            >
              <svg v-if="sheet.copied" class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 12.5 9.5 18 20 6.5" /></svg
              >{{ sheet.copied ? 'Copied' : 'Copy link' }}
            </button>
            <p class="mt-help" role="status">
              {{ sheet.copied ? 'Link copied. Paste it into a message to your teammate.' : '' }}
            </p>
            <button
              class="mt-button mt-button--secondary mt-button--block"
              type="button"
              @click="close"
            >
              Done
            </button>
          </template>

          <template v-else-if="sheet.kind === 'role'">
            <ul
              class="mt-listbox"
              role="listbox"
              tabindex="0"
              data-first
              :aria-label="sheetTitle"
              :aria-activedescendant="`tm-role-${sheet.choice}`"
              @keydown="onRoleKey"
            >
              <li
                v-for="r in ROLES"
                :id="`tm-role-${r.value}`"
                :key="r.value"
                class="mt-option"
                :class="{ 'mt-option--active': sheet.choice === r.value }"
                role="option"
                :aria-selected="sheet.choice === r.value"
                @click="sheet.choice = r.value"
              >
                <span class="mt-option__text"
                  >{{ r.label }}<span class="mt-option__sub">{{ r.sub }}</span></span
                ><svg
                  v-if="sheet.choice === r.value"
                  class="mt-icon mt-option__check"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <path d="M4 12.5 9.5 18 20 6.5" />
                </svg>
              </li>
            </ul>
            <button
              class="mt-button mt-button--primary mt-button--block"
              type="button"
              :aria-busy="pending || undefined"
              @click="confirm"
            >
              {{ pending ? 'Saving…' : 'Save role' }}
            </button>
          </template>

          <template v-else>
            <p v-if="sheet.kind === 'revoke'" id="tm-sheet-desc">
              Created by {{ creatorName(sheet.invite) }} · {{ expiry(sheet.invite).toLowerCase() }}.
              Anyone who hasn't joined yet won't be able to use it. People who already joined keep
              their access.
            </p>
            <template v-else-if="sheet.kind === 'leave'">
              <div v-if="problem !== 'last_admin'" id="tm-sheet-desc" class="tm-confirm-body">
                <p v-if="sheet.sole">
                  You're the last member. {{ bootstrap?.team.name }} and all its matches and decks
                  will be deleted in 30 days, and nobody can rejoin it.
                </p>
                <template v-else>
                  <p>
                    You lose access to its matches, decks and results right away. Your matches stay
                    in the team's results, marked “Former member”, and your invite links stop
                    working.
                  </p>
                  <p>
                    An invite link can't bring you back. To return, ask one of its admins to restore
                    your access.
                  </p>
                </template>
              </div>
            </template>
            <p v-else id="tm-sheet-desc">
              {{ sheet.member.displayName.split(' ')[0] }} loses access right away and is signed
              out. Their decks and matches stay in team results, marked “Former member”. Their
              invite links stop working. An old invite link can't bring them back; an admin can
              restore access.
            </p>
            <button
              v-if="!(sheet.kind === 'leave' && problem === 'last_admin')"
              class="mt-button mt-button--danger mt-button--block"
              type="button"
              :aria-busy="pending || undefined"
              @click="confirm"
            >
              {{
                CONFIRM[sheet.kind === 'leave' && sheet.sole ? 'leaveSole' : sheet.kind][
                  pending ? 1 : 0
                ]
              }}
            </button>
            <button
              class="mt-button mt-button--secondary mt-button--block"
              type="button"
              data-cancel
              :aria-disabled="pending || undefined"
              @click="close"
            >
              Cancel
            </button>
          </template>
        </div>
      </template>
    </dialog>
  </div>
</template>

<style scoped>
.tm-page {
  max-width: 720px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-5);
}
.tm-page :is(h1, h2, p) {
  margin: 0;
}
@media (min-width: 960px) {
  .tm-page {
    padding: 0 var(--mt-space-6);
  }
}
.tm-stack {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-4);
}
.tm-section {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-2);
}
.tm-skel-title {
  width: 45%;
  height: 28px;
}
.tm-skel-row {
  width: 100%;
  height: 60px;
}
/* The always-present live region cancels the flex gap it would add while empty. */
.tm-live:empty {
  margin-bottom: calc(-1 * var(--mt-space-5));
}
.tm-section h2 {
  font-size: var(--mt-text-lg);
  line-height: var(--mt-leading-tight);
}
.tm-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--mt-space-3);
}
.tm-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-2);
}
.mt-deck-picker {
  display: flex;
  align-items: center;
  gap: var(--mt-space-3);
  min-height: 60px;
  padding: var(--mt-space-2) var(--mt-space-3) var(--mt-space-2) var(--mt-space-4);
  background: var(--mt-color-surface);
  border: var(--mt-border-width) solid var(--mt-color-border-strong);
  border-radius: var(--mt-radius-md);
}
.mt-deck-picker__body {
  flex: 1;
  min-width: 160px;
}
.mt-deck-picker__name {
  display: block;
  font-weight: var(--mt-weight-semibold);
  font-size: var(--mt-text-lg);
  line-height: var(--mt-leading-tight);
  overflow-wrap: anywhere;
}
.mt-deck-picker__meta {
  display: flex;
  flex-wrap: wrap;
  gap: var(--mt-space-2);
  align-items: center;
  margin-top: var(--mt-space-1);
  font-size: var(--mt-text-sm);
  color: var(--mt-color-text-muted);
}
.tm-row {
  flex-wrap: wrap;
}
.tm-row-actions {
  display: flex;
  gap: var(--mt-space-1);
}
@media (max-width: 599px) {
  .tm-row .mt-deck-picker__body {
    flex-basis: 100%;
  }
}
.mt-disclosure {
  align-self: flex-start;
}
.mt-field {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-2);
}
.tm-form {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-4);
  padding: var(--mt-space-4);
}
.tm-leave {
  align-self: flex-start;
}
.tm-confirm-body {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-2);
}
.tm-link {
  font-family: var(--mt-font-mono);
  font-size: var(--mt-text-sm);
  padding-left: var(--mt-space-3);
}
/* The shared sheet (src/assets/sheet.css), centred in the content column beside the sidebar. */
@media (min-width: 960px) {
  dialog.tm-sheet {
    inset: var(--mt-space-10) auto auto
      calc(var(--mt-sidebar-width) + (100% - var(--mt-sidebar-width) - 480px) / 2);
    transform: none;
  }
}
</style>

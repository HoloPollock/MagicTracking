<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  ARCHETYPE_MERGE_FORMAT_MISMATCH,
  ARCHETYPE_MERGE_SELF,
  ARCHETYPE_MERGE_TARGET_ALIAS,
  ARCHETYPE_NAME_MAX,
  ARCHETYPE_NAME_TAKEN,
  renameArchetypeRequestSchema,
  type AdminArchetype,
} from '../../shared/contracts/archetypes'
import { FORMATS, formatSchema, type Format } from '../../shared/contracts/common'
import { normalizeArchetypeName } from '../../shared/domain/archetype-name'
import FieldError from '../components/FieldError.vue'
import OpponentPicker from '../components/logger/OpponentPicker.vue'
import { useArchetypeAdmin, type ArchetypeProblem } from '../composables/useArchetypeAdmin'
import { useSession } from '../composables/useSession'
import { onRadioGroupKey } from '../lib/radio'
import { matchCount } from '../lib/results'

const { bootstrap } = useSession()
/** Follows the server's capability, never the role name; the server refuses non-admins anyway. */
const canManage = computed(() => bootstrap.value?.capabilities.canManageArchetypes ?? false)

// The format is a shareable filter, so it lives in the URL query.
const route = useRoute()
const router = useRouter()
const FORMAT_VALUES = formatSchema.options
const format = computed<Format>(() => formatSchema.safeParse(route.query.format).data ?? 'modern')
const formatLabel = computed(() => FORMATS[format.value])
function setFormat(next: string) {
  void router.replace({ query: { ...route.query, format: next } })
}

const admin = useArchetypeAdmin(() => format.value)
const { archetypes, status, stale } = admin
/** The "Merged into …" confirmation; it belongs to the format it happened in. */
const notice = ref<string | null>(null)
watch(
  [format, canManage],
  ([, can]) => {
    notice.value = null
    if (can) void admin.load()
  },
  { immediate: true },
)

const deckCount = (n: number) => `${n} ${n === 1 ? 'deck' : 'decks'}`
const counts = (a: Pick<AdminArchetype, 'deckCount' | 'matchCount'>) =>
  `${deckCount(a.deckCount)}, ${matchCount(a.matchCount)}`

// ---- Sheets: one native dialog, whose content follows `sheet` (mockup 95-admin-archetypes).
type Sheet =
  | { kind: 'rename'; archetype: AdminArchetype; name: string }
  | { kind: 'merge'; archetype: AdminArchetype; target: AdminArchetype | null }
const sheet = ref<Sheet | null>(null)
const dialog = ref<HTMLDialogElement | null>(null)
const heading = ref<HTMLElement | null>(null)
const pending = ref(false)
const problem = ref<ArchetypeProblem | null>(null)
let opener: HTMLElement | null = null

async function open(next: Sheet, event?: Event) {
  if (event) opener = event.currentTarget as HTMLElement
  sheet.value = next
  problem.value = null
  notice.value = null
  if (!dialog.value?.open) dialog.value?.showModal()
  await nextTick()
  dialog.value?.querySelector<HTMLElement>('[data-first], input')?.focus()
}
function close() {
  if (pending.value) return
  dialog.value?.close()
  sheet.value = null
  ;(opener?.isConnected ? opener : heading.value)?.focus()
}
// A refresh after a lost answer can remove or move the row whose button has focus; both drop it.
watch(archetypes, async () => {
  const focused = document.activeElement as HTMLElement | null
  await nextTick()
  ;(focused?.isConnected ? focused : heading.value)?.focus()
})
/** Back can change the format under an open dialog; a save still waiting keeps its dialog for the answer. */
watch(format, () => {
  if (sheet.value) close()
})
/** The open dialog's archetype is in another format than the page: a save that waited through Back. */
const offPage = computed(() => !!sheet.value && sheet.value.archetype.format !== format.value)
const sheetFormatLabel = computed(() => FORMATS[sheet.value?.archetype.format ?? format.value])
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

/** A failed rename may have saved, so from then on a name is sent even when it matches the list (as when `stale`). */
let renameFailed = false
async function save() {
  const s = sheet.value
  if (s?.kind !== 'rename' || pending.value) return
  const parsed = renameArchetypeRequestSchema.safeParse({ displayName: s.name })
  if (!parsed.success) return void (problem.value = 'invalid')
  if (parsed.data.displayName === s.archetype.displayName && !renameFailed && !stale.value)
    return close()
  pending.value = true
  problem.value = null
  const result = await admin
    .rename(s.archetype, parsed.data.displayName)
    .finally(() => (pending.value = false))
  if (!result.ok) {
    renameFailed = true
    return void (problem.value = result.problem)
  }
  close()
}

/**
 * The archetype the duplicate name belongs to, for "Merge instead". Merged aliases keep their
 * names, so a clash with an alias points at the archetype it reports as.
 */
const duplicate = computed(() => {
  const s = sheet.value
  if (s?.kind !== 'rename') return undefined
  const name = normalizeArchetypeName(s.name)
  const same = (x: { displayName: string }) => normalizeArchetypeName(x.displayName) === name
  return admin.targetsFor(s.archetype).find((a) => same(a) || a.aliases.some(same))
})
const renameError = computed(() => {
  const s = sheet.value
  if (s?.kind !== 'rename' || !problem.value) return undefined
  if (problem.value === ARCHETYPE_NAME_TAKEN) {
    const name = duplicate.value?.displayName ?? s.name.trim()
    const taken = `${sheetFormatLabel.value} already has an archetype called “${name}”.`
    return offPage.value ? taken : `${taken} Merge them instead.`
  }
  if (problem.value === 'invalid') return `Enter a name of up to ${ARCHETYPE_NAME_MAX} characters.`
  return "Couldn't save the name. Check your connection, then try again."
})
function mergeInstead() {
  const s = sheet.value
  if (s?.kind !== 'rename') return
  void open({ kind: 'merge', archetype: s.archetype, target: duplicate.value ?? null })
}

// The picker works on the logger's archetype shape; every row here is canonical.
const targets = computed(() => {
  const s = sheet.value
  if (s?.kind !== 'merge') return []
  return admin.targetsFor(s.archetype).map((a) => ({ ...a, canonicalId: a.id }))
})
function chooseTarget(id: string) {
  const s = sheet.value
  if (s?.kind !== 'merge') return
  s.target = admin.targetsFor(s.archetype).find((a) => a.id === id) ?? null
  problem.value = null
}
const mergeError = computed(() => {
  const s = sheet.value
  if (s?.kind !== 'merge' || !problem.value) return undefined
  const target = s.target?.displayName ?? 'That archetype'
  switch (problem.value) {
    case ARCHETYPE_MERGE_FORMAT_MISMATCH:
      return `“${target}” is in another format. You can only merge archetypes in the same format (${sheetFormatLabel.value}).`
    case ARCHETYPE_MERGE_SELF:
      return "An archetype can't be merged into itself. Choose another archetype."
    case ARCHETYPE_MERGE_TARGET_ALIAS:
      return `“${target}” is already merged into another archetype. Choose the archetype it reports as.`
    case 'invalid':
      return "Couldn't merge these archetypes. Reload the page, then try again."
    default:
      return "Couldn't merge. Check your connection, then try again."
  }
})
async function merge() {
  const s = sheet.value
  if (s?.kind !== 'merge' || !s.target || pending.value) return
  pending.value = true
  problem.value = null
  const target = s.target
  const result = await admin.merge(s.archetype, target).finally(() => (pending.value = false))
  if (!result.ok) return void (problem.value = result.problem)
  close()
  if (s.archetype.format === format.value) notice.value = target.displayName
}

const sheetTitle = computed(() => {
  const s = sheet.value
  if (!s) return ''
  return `${s.kind === 'rename' ? 'Rename' : 'Merge'} “${s.archetype.displayName}”`
})
</script>

<template>
  <div class="tm-page">
    <h1 ref="heading" class="mt-page-title" tabindex="-1">Archetypes</h1>

    <template v-if="!canManage">
      <div class="mt-alert mt-alert--info">
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="5" y="11" width="14" height="9" rx="2" />
          <path d="M8 11V8a4 4 0 0 1 8 0v3" />
        </svg>
        <div class="mt-alert__body">
          <span class="mt-alert__title">Only admins can manage archetypes</span
          ><span>Ask an admin if two archetypes should be renamed or merged.</span>
        </div>
      </div>
      <RouterLink class="mt-button mt-button--primary mt-button--block" :to="{ name: 'logger' }"
        >Back to logging</RouterLink
      >
    </template>

    <template v-else>
      <p class="mt-help">
        Admins can rename an archetype or merge duplicates. Members create archetypes while logging.
      </p>
      <div role="status">
        <div v-if="notice" class="mt-alert mt-alert--success">
          <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 12.5 9.5 18 20 6.5" />
          </svg>
          <div class="mt-alert__body">
            <span class="mt-alert__title">Merged into {{ notice }}</span
            ><span>Reports now combine both names. Past matches are unchanged.</span>
          </div>
        </div>
        <p v-if="stale && status === 'ready'" class="mt-help aa-stale">
          Couldn't refresh the list, so it may be out of date.
          <button class="mt-button mt-button--tertiary" type="button" @click="admin.load(true)">
            Try again
          </button>
        </p>
      </div>
      <div
        class="mt-segmented"
        role="radiogroup"
        aria-label="Format"
        :style="{ gridTemplateColumns: `repeat(${FORMAT_VALUES.length}, 1fr)` }"
        @keydown="onRadioGroupKey($event, FORMAT_VALUES, format, setFormat)"
      >
        <button
          v-for="f in FORMAT_VALUES"
          :key="f"
          class="mt-segmented__option"
          type="button"
          role="radio"
          :data-value="f"
          :aria-checked="format === f"
          :tabindex="format === f ? 0 : -1"
          @click="setFormat(f)"
        >
          {{ FORMATS[f] }}
        </button>
      </div>

      <div v-if="status === 'loading'" class="aa-stack" role="status" aria-busy="true">
        <span class="mt-sr-only">Loading archetypes</span>
        <span class="mt-skeleton" style="height: 300px" />
      </div>
      <template v-else-if="status === 'failed'">
        <div class="mt-alert mt-alert--danger" role="alert">
          <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7.5v5.5M12 16.5v.01" />
          </svg>
          <div class="mt-alert__body">
            <span class="mt-alert__title">Couldn't load archetypes</span
            ><span>Check your connection, then try again.</span>
          </div>
        </div>
        <button
          class="mt-button mt-button--primary mt-button--block"
          type="button"
          @click="admin.load()"
        >
          Try again
        </button>
      </template>
      <div v-else-if="!archetypes.length" class="mt-table-wrap">
        <div class="mt-table__empty">
          <strong>No {{ formatLabel }} archetypes yet</strong
          ><span class="mt-help">They appear here when members create them while logging.</span>
        </div>
      </div>
      <div
        v-else
        class="mt-table-wrap"
        tabindex="0"
        role="region"
        :aria-label="`${formatLabel} archetypes`"
      >
        <table class="mt-table">
          <caption>
            {{
              formatLabel
            }}
            archetypes<span
              >Counts use each archetype as logged. Merged names count toward their target.</span
            >
          </caption>
          <thead>
            <tr>
              <th scope="col">Archetype</th>
              <th scope="col">Used in</th>
              <th scope="col"><span class="mt-sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="a in archetypes" :key="a.id">
              <th scope="row">
                {{ a.displayName
                }}<span v-if="a.aliases.length" class="mt-help aa-aliases"
                  >Also reported for: {{ a.aliases.map((x) => x.displayName).join(', ') }}</span
                >
              </th>
              <td>{{ deckCount(a.deckCount) }}<br />{{ matchCount(a.matchCount) }}</td>
              <td class="aa-actions">
                <button
                  class="mt-button mt-button--tertiary"
                  type="button"
                  :aria-label="`Rename ${a.displayName}`"
                  @click="open({ kind: 'rename', archetype: a, name: a.displayName }, $event)"
                >
                  Rename
                </button>
                <button
                  class="mt-button mt-button--tertiary"
                  type="button"
                  :aria-label="`Merge ${a.displayName} into another archetype`"
                  @click="open({ kind: 'merge', archetype: a, target: null }, $event)"
                >
                  Merge
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <dialog
      ref="dialog"
      class="mt-sheet aa-sheet"
      aria-labelledby="aa-sheet-title"
      @cancel.prevent="close"
      @close="onNativeClose"
    >
      <template v-if="sheet">
        <div class="mt-sheet__header">
          <h2 id="aa-sheet-title" class="mt-sheet__title">{{ sheetTitle }}</h2>
          <button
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

        <form v-if="sheet.kind === 'rename'" class="aa-form" novalidate @submit.prevent="save">
          <div class="mt-field">
            <label class="mt-label" for="aa-rename">New name</label>
            <input
              id="aa-rename"
              v-model="sheet.name"
              class="mt-input aa-input"
              :class="{ 'mt-input--invalid': renameError }"
              autocomplete="off"
              :aria-invalid="renameError ? 'true' : undefined"
              :aria-describedby="renameError ? 'aa-rename-error' : undefined"
              @input="problem = null"
            />
            <FieldError v-if="renameError" id="aa-rename-error">{{ renameError }}</FieldError>
          </div>
          <p class="mt-help">
            Renaming changes the name everywhere, including past matches and reports.
          </p>
          <button
            class="mt-button mt-button--primary mt-button--block"
            type="submit"
            :aria-disabled="pending || undefined"
            :aria-busy="pending || undefined"
          >
            {{ pending ? 'Saving…' : 'Save name' }}
          </button>
          <button
            v-if="problem === ARCHETYPE_NAME_TAKEN && !offPage"
            class="mt-button mt-button--secondary mt-button--block"
            type="button"
            @click="mergeInstead"
          >
            Merge instead
          </button>
        </form>

        <div v-else class="aa-form">
          <OpponentPicker
            :archetypes="targets"
            :list-loaded="!offPage"
            :format-label="sheetFormatLabel"
            :value="
              sheet.target
                ? {
                    kind: 'known',
                    archetype: { id: sheet.target.id, displayName: sheet.target.displayName },
                  }
                : null
            "
            :error="mergeError"
            label="Merge into"
            clear-label="Clear merge target"
            id-base="aa-merge"
            :allow-unknown="false"
            :allow-create="false"
            @select="(o) => o.kind === 'known' && chooseTarget(o.archetype.id)"
            @clear="chooseTarget('')"
          >
            <p class="mt-help">
              Only {{ sheetFormatLabel }} archetypes are listed. Archetypes in different formats
              can't be merged.
            </p>
          </OpponentPicker>
          <template v-if="sheet.target">
            <div class="mt-alert mt-alert--info">
              <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 11v5.5M12 7.5v.01" />
              </svg>
              <div class="mt-alert__body">
                <span class="mt-alert__title">What happens</span>
                <span
                  >“{{ sheet.archetype.displayName }}” ({{ counts(sheet.archetype) }}) will be
                  reported as “{{ sheet.target.displayName }}” ({{ counts(sheet.target) }} →
                  {{
                    counts({
                      deckCount: sheet.target.deckCount + sheet.archetype.deckCount,
                      matchCount: sheet.target.matchCount + sheet.archetype.matchCount,
                    })
                  }}).</span
                >
                <span
                  >History is kept: every deck and match keeps its original record, and reports
                  combine them under “{{ sheet.target.displayName }}”. “{{
                    sheet.archetype.displayName
                  }}” disappears from suggestions.</span
                >
              </div>
            </div>
            <button
              class="mt-button mt-button--primary mt-button--block"
              type="button"
              :aria-disabled="pending || undefined"
              :aria-busy="pending || undefined"
              @click="merge"
            >
              {{ pending ? 'Merging…' : 'Merge archetypes' }}
            </button>
          </template>
          <button
            class="mt-button mt-button--secondary mt-button--block"
            type="button"
            :aria-disabled="pending || undefined"
            @click="close"
          >
            Cancel
          </button>
        </div>
      </template>
    </dialog>
  </div>
</template>

<style scoped>
.tm-page {
  max-width: 720px;
  margin: 0 auto;
  padding: var(--mt-space-4);
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-5);
}
.tm-page :is(h1, p) {
  margin: 0;
}
@media (min-width: 960px) {
  .tm-page {
    padding: 0 var(--mt-space-6);
  }
}
.aa-stack {
  display: flex;
  flex-direction: column;
}
.aa-aliases {
  display: block;
  font-weight: var(--mt-weight-regular);
}
.aa-stale {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--mt-space-2);
}
.aa-actions {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
}
.aa-input {
  padding-left: var(--mt-space-3);
}
.mt-field {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-2);
}
.aa-form {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-4);
  padding: var(--mt-space-4);
}
/* The design system's table (mockup 95-admin-archetypes); this is its first use in the app. */
.mt-table-wrap {
  /* Contains the absolutely positioned screen-reader text, so it can't widen the page. */
  position: relative;
  /* Lets the caption size to the visible card (cqi), not the wider scrolling table. */
  container-type: inline-size;
  overflow-x: auto;
  border: var(--mt-border-width) solid var(--mt-color-border);
  border-radius: var(--mt-radius-lg);
  background: var(--mt-color-surface);
}
.mt-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--mt-text-sm);
  font-variant-numeric: tabular-nums;
}
.mt-table caption {
  text-align: left;
  padding: var(--mt-space-3) var(--mt-space-4);
  font-weight: var(--mt-weight-semibold);
  font-size: var(--mt-text-md);
}
.mt-table caption span {
  display: block;
  max-width: calc(100cqi - 2 * var(--mt-space-4));
  font-weight: var(--mt-weight-regular);
  font-size: var(--mt-text-sm);
  color: var(--mt-color-text-muted);
}
.mt-table th,
.mt-table td {
  padding: var(--mt-space-3);
  border-top: var(--mt-border-width) solid var(--mt-color-border);
  text-align: right;
  white-space: nowrap;
}
.mt-table th:first-child {
  text-align: left;
  white-space: normal;
  padding-left: var(--mt-space-4);
  min-width: 128px;
}
.mt-table thead th {
  font-size: var(--mt-text-xs);
  font-weight: var(--mt-weight-semibold);
  color: var(--mt-color-text-muted);
  background: var(--mt-color-surface-sunken);
}
.mt-table tbody tr:hover {
  background: var(--mt-color-surface-sunken);
}
.mt-table__empty {
  padding: var(--mt-space-8) var(--mt-space-4);
  text-align: center;
  color: var(--mt-color-text-muted);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--mt-space-2);
}
/* The shared sheet (src/assets/sheet.css), centred in the content column beside the sidebar (mockup 95). */
.mt-sheet__title {
  margin: 0;
}
@media (min-width: 960px) {
  dialog.aa-sheet {
    inset: var(--mt-space-10) auto auto
      calc(var(--mt-sidebar-width) + (100% - var(--mt-sidebar-width) - 480px) / 2);
    transform: none;
  }
}
</style>

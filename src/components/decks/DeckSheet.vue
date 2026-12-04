<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Archetype } from '../../../shared/contracts/archetypes'
import { FORMATS, type Format } from '../../../shared/contracts/common'
import { DECK_HAS_MATCHES, type Deck, type TeamDeck } from '../../../shared/contracts/decks'
import { createArchetype, loadCatalog } from '../../composables/useArchetypes'
import { useDeckForm, type DeckField } from '../../composables/useDeckForm'
import type { useDecks } from '../../composables/useDecks'
import type { DraftOpponent } from '../../composables/useMatchDraft'
import type { ApiError } from '../../lib/api'
import FieldError from '../FieldError.vue'
import OpponentPicker from '../logger/OpponentPicker.vue'

export type SheetOutcome = { kind: 'created' | 'saved' | 'archived' | 'deleted'; deck: Deck }

const props = defineProps<{
  /** The deck being edited; null creates one. */
  deck: TeamDeck | null
  /** The viewer's own decks, active and archived, for the duplicate-name check. */
  ownDecks: readonly TeamDeck[]
  decks: ReturnType<typeof useDecks>
}>()
const emit = defineEmits<{ close: []; done: [outcome: SheetOutcome]; reload: [] }>()

const form = useDeckForm({ deck: props.deck ?? undefined, ownDecks: () => props.ownDecks })
const { draft, errors } = form
const editing = props.deck !== null
const formats = Object.keys(FORMATS) as Format[]

const dialog = ref<HTMLDialogElement | null>(null)
const closeButton = ref<HTMLButtonElement | null>(null)
const nameInput = ref<HTMLInputElement | null>(null)
const formatGroup = ref<HTMLElement | null>(null)
const picker = ref<InstanceType<typeof OpponentPicker> | null>(null)
const reloadButton = ref<HTMLButtonElement | null>(null)
const archiveButton = ref<HTMLButtonElement | null>(null)
const deleteButton = ref<HTMLButtonElement | null>(null)

onMounted(async () => {
  dialog.value?.showModal()
  await nextTick()
  nameInput.value?.focus()
})
let unmounting = false
onBeforeUnmount(() => {
  unmounting = true
  dialog.value?.close()
})
/**
 * Browsers let a page cancel Esc only once per user activation; a second Esc closes the dialog
 * natively. Treat that as a close request: reopen it, then ask as usual.
 */
function onNativeClose() {
  if (unmounting) return
  dialog.value?.showModal()
  void requestClose()
}
/** A drag that starts in a field and ends on the backdrop is not a backdrop tap. */
let pressedBackdrop = false
function onBackdropClick(event: MouseEvent) {
  if (pressedBackdrop && event.target === dialog.value) void requestClose()
  pressedBackdrop = false
}

// ---- Archetype: the logger's combobox, scoped to the chosen format, with inline create.
const catalog = ref<readonly Archetype[]>([])
const archetypeProblem = ref<string | null>(null)
/** The server matched an existing archetype instead of creating a duplicate (mockup 121). */
const conflictNote = ref('')
watch(
  () => draft.format,
  async (format) => {
    catalog.value = []
    archetypeProblem.value = null
    if (!format) return
    try {
      const list = await loadCatalog(format)
      if (draft.format === format) catalog.value = list
    } catch {
      if (draft.format === format)
        archetypeProblem.value = "Couldn't load the archetypes. Close this and try again."
    }
  },
  { immediate: true },
)
const archetypeValue = computed<DraftOpponent | null>(() =>
  draft.archetype ? { kind: 'known', archetype: draft.archetype } : null,
)
function selectArchetype(value: DraftOpponent) {
  if (value.kind !== 'known') return
  draft.archetype = value.archetype
  archetypeProblem.value = null
  conflictNote.value = ''
}
function clearArchetype() {
  draft.archetype = null
  conflictNote.value = ''
}
const creating = ref(false)
async function createNamed(displayName: string) {
  const format = draft.format
  if (!format || creating.value) return
  creating.value = true
  archetypeProblem.value = null
  try {
    const { archetype, created } = await createArchetype(format, displayName)
    if (draft.format !== format) return // the format changed meanwhile
    selectArchetype({ kind: 'known', archetype })
    if (!created)
      conflictNote.value = `“${archetype.displayName}” already exists in ${FORMATS[format]}, so it's selected instead of creating a duplicate.`
    // createArchetype already added it to the cached catalog; a failure here is harmless.
    catalog.value = await loadCatalog(format).catch(() => catalog.value)
  } catch {
    if (draft.format === format)
      archetypeProblem.value = "Couldn't create the archetype. Check your connection and try again."
  } finally {
    creating.value = false
  }
}

// ---- Format: a radio group with one tab stop and arrow keys.
function setFormat(format: Format) {
  form.setFormat(format)
  conflictNote.value = ''
}
function onFormatKey(event: KeyboardEvent, index: number) {
  if (event.altKey || event.ctrlKey || event.metaKey) return // e.g. Alt+Left is browser Back
  const last = formats.length - 1
  const targets: Record<string, number> = {
    ArrowRight: index === last ? 0 : index + 1,
    ArrowDown: index === last ? 0 : index + 1,
    ArrowLeft: index === 0 ? last : index - 1,
    ArrowUp: index === 0 ? last : index - 1,
    Home: 0,
    End: last,
  }
  const next = targets[event.key]
  if (next === undefined) return
  event.preventDefault()
  setFormat(formats[next]!)
  formatGroup.value?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus()
}
const formatTabStop = (format: Format, index: number) =>
  draft.format ? draft.format === format : index === 0

// ---- Save, and what the sheet shows when it can't.
const saving = ref(false)
const stale = ref(false)
const failure = ref<string | null>(null)
/** Only a failed save turns Save into "Try again"; a failed archive or delete doesn't. */
const saveFailed = ref(false)
const saveButton = ref<HTMLButtonElement | null>(null)
/** The fields go inert while saving, so focus inside them moves to Save first. */
function startSaving() {
  if (document.activeElement?.closest('.dk-fields')) saveButton.value?.focus()
  saving.value = true
}
const showSummary = ref(false)
const canDelete = ref(!props.deck?.hasMatches)
const deleteProblem = ref('')

const order: DeckField[] = ['name', 'format', 'archetype']
const invalid = computed(() => order.filter((f) => errors.value[f]))
const summary = computed(() => {
  const asks = invalid.value.map((field) => {
    if (field === 'format') return 'choose a format'
    if (field === 'archetype') return 'choose an archetype'
    if (errors.value.name === 'Give the deck a name.') return 'name the deck'
    return 'change the deck name'
  })
  const text = asks.length > 1 ? `${asks.slice(0, -1).join(', ')} and ${asks.at(-1)}` : asks[0]!
  return {
    title: `Check ${asks.length} field${asks.length > 1 ? 's' : ''}`,
    text: `${text[0]!.toUpperCase()}${text.slice(1)}.`,
  }
})
async function focusFirstInvalid() {
  showSummary.value = true
  await nextTick()
  const first = invalid.value[0]
  if (first === 'name') nameInput.value?.focus()
  else if (first === 'format')
    formatGroup.value?.querySelector<HTMLElement>('[role="radio"][tabindex="0"]')?.focus()
  else if (first === 'archetype') picker.value?.focus()
}

async function onFailure(error: ApiError) {
  if (error.code === 'stale_edit') {
    stale.value = true
    await nextTick()
    reloadButton.value?.focus()
    return
  }
  if (error.fieldErrors) {
    form.applyServerErrors(error.fieldErrors)
    if (invalid.value.length) return focusFirstInvalid()
  }
  failure.value =
    error.code === 'network_error'
      ? 'Your entry is still here. Check your connection and try again.'
      : `Your entry is still here. ${error.message}`
}
async function onActionFailure(error: ApiError) {
  await onFailure(error)
  await nextTick()
  if (!stale.value && !invalid.value.length) saveButton.value?.focus()
}

async function save() {
  if (saving.value || stale.value) return
  failure.value = null
  saveFailed.value = false
  if (!form.validate()) return focusFirstInvalid()
  showSummary.value = false
  startSaving()
  const res = props.deck
    ? await props.decks.edit(props.deck, form.toEditRequest())
    : await props.decks.create(form.toCreateRequest())
  saving.value = false
  if (res.ok) return emit('done', { kind: editing ? 'saved' : 'created', deck: res.deck! })
  saveFailed.value = !res.error.fieldErrors && res.error.code !== 'stale_edit'
  await onActionFailure(res.error)
}
const saveLabel = computed(() =>
  saving.value
    ? 'Saving…'
    : saveFailed.value
      ? 'Try again'
      : editing
        ? 'Save changes'
        : 'Create deck',
)

async function archive() {
  if (saving.value || !props.deck) return
  failure.value = null
  startSaving()
  const res = await props.decks.setArchived(props.deck, true)
  saving.value = false
  if (res.ok) emit('done', { kind: 'archived', deck: res.deck! })
  else await onActionFailure(res.error)
}

// ---- Delete: an alertdialog whose first focus is Cancel.
const deleteDialog = ref<HTMLDialogElement | null>(null)
const deleteCancel = ref<HTMLButtonElement | null>(null)
async function askDelete() {
  deleteDialog.value?.showModal()
  await nextTick()
  deleteCancel.value?.focus()
}
function cancelDelete() {
  deleteDialog.value?.close()
  deleteButton.value?.focus()
}
async function confirmDelete() {
  deleteDialog.value?.close()
  if (saving.value || !props.deck) return
  failure.value = null
  startSaving()
  const res = await props.decks.remove(props.deck)
  saving.value = false
  if (res.ok) return emit('done', { kind: 'deleted', deck: props.deck })
  if (res.error.fieldErrors?.id?.some((p) => p.code === DECK_HAS_MATCHES)) {
    canDelete.value = false
    deleteProblem.value = "This deck has matches now, so it can't be deleted. Archive it instead."
    await nextTick()
    archiveButton.value?.focus()
    return
  }
  await onActionFailure(res.error)
}

// ---- Closing: unsaved changes ask first (mockup 121), unless a stale edit left nothing to save.
const discardDialog = ref<HTMLDialogElement | null>(null)
const keepEditingButton = ref<HTMLButtonElement | null>(null)
async function requestClose() {
  if (saving.value) return
  if (!form.dirty.value || stale.value) return emit('close')
  discardDialog.value?.showModal()
  await nextTick()
  keepEditingButton.value?.focus()
}
function keepEditing() {
  discardDialog.value?.close()
  closeButton.value?.focus()
}
function discard() {
  discardDialog.value?.close()
  emit('close')
}

const reloading = ref(false)
async function reloadLatest() {
  if (reloading.value) return
  reloading.value = true
  await props.decks.load()
  reloading.value = false
  emit('reload')
}

defineExpose({ dirty: computed(() => form.dirty.value && !stale.value), requestClose })

const title = editing ? 'Edit deck' : 'New deck'
const deckName = props.deck?.name ?? ''
</script>

<template>
  <dialog
    ref="dialog"
    class="mt-sheet dk-sheet"
    aria-labelledby="deck-sheet-title"
    @cancel.prevent="requestClose"
    @close="onNativeClose"
    @pointerdown="pressedBackdrop = $event.target === dialog"
    @click="onBackdropClick"
  >
    <div class="mt-sheet__header">
      <h2 id="deck-sheet-title" class="mt-sheet__title">{{ title }}</h2>
      <button
        ref="closeButton"
        class="mt-icon-button"
        type="button"
        aria-label="Close"
        @click="requestClose"
      >
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
    </div>
    <form class="dk-form" novalidate :aria-busy="saving || undefined" @submit.prevent="save">
      <div v-if="stale" class="mt-alert mt-alert--warning" role="alert">
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7.5v5.5M12 16.5v.01" />
        </svg>
        <div class="mt-alert__body">
          <span class="mt-alert__title">This deck changed somewhere else</span>
          <span
            >It was edited in another tab or on another device after you opened it. Reload to see
            the latest version, then make your change again. Your edits here won't be saved.</span
          >
          <button
            ref="reloadButton"
            class="mt-button mt-button--primary"
            type="button"
            :aria-busy="reloading || undefined"
            @click="reloadLatest"
          >
            Reload latest version
          </button>
        </div>
      </div>
      <div v-else-if="showSummary && invalid.length" class="mt-alert mt-alert--danger" role="alert">
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7.5v5.5M12 16.5v.01" />
        </svg>
        <div class="mt-alert__body">
          <span class="mt-alert__title">{{ summary.title }}</span><span>{{ summary.text }}</span>
        </div>
      </div>
      <div v-else-if="failure" class="mt-alert mt-alert--danger" role="alert">
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7.5v5.5M12 16.5v.01" />
        </svg>
        <div class="mt-alert__body">
          <span class="mt-alert__title">Couldn't save the deck</span><span>{{ failure }}</span>
        </div>
      </div>

      <div class="dk-fields" :inert="saving || stale || undefined">
        <div class="mt-field">
          <label class="mt-label" for="deck-name">Deck name</label>
          <input
            id="deck-name"
            ref="nameInput"
            v-model="draft.name"
            class="mt-input dk-input"
            :class="{ 'mt-input--invalid': errors.name }"
            autocomplete="off"
            :aria-invalid="errors.name ? 'true' : undefined"
            :aria-describedby="errors.name ? 'deck-name-error' : undefined"
          />
          <FieldError v-if="errors.name" id="deck-name-error">{{ errors.name }}</FieldError>
        </div>

        <div v-if="form.formatLocked" class="mt-field">
          <span id="deck-format-label" class="mt-label">Format</span>
          <div
            class="mt-selection mt-selection--unknown"
            role="group"
            aria-labelledby="deck-format-label"
          >
            <span class="mt-selection__text">{{ FORMATS[draft.format!] }}</span>
          </div>
          <p class="mt-help">
            {{
              deck?.hasMatches
                ? "Locked: this deck has matches. A deck's format can't change after its first match."
                : "You can't change the format here yet. To play another format, create a new deck."
            }}
          </p>
        </div>
        <div v-else class="mt-field">
          <span id="deck-format-label" class="mt-label">Format</span>
          <div
            ref="formatGroup"
            class="mt-segmented mt-segmented--3"
            role="radiogroup"
            aria-labelledby="deck-format-label"
            :aria-invalid="errors.format ? 'true' : undefined"
            :aria-describedby="errors.format ? 'deck-format-error' : undefined"
          >
            <button
              v-for="(f, i) in formats"
              :key="f"
              class="mt-segmented__option"
              type="button"
              role="radio"
              :aria-checked="draft.format === f"
              :tabindex="formatTabStop(f, i) ? 0 : -1"
              @click="setFormat(f)"
              @keydown="onFormatKey($event, i)"
            >
              {{ FORMATS[f] }}
            </button>
          </div>
          <FieldError v-if="errors.format" id="deck-format-error">{{ errors.format }}</FieldError>
          <p class="mt-help">
            Changing the format clears the archetype, because archetypes belong to one format.
          </p>
        </div>

        <div class="dk-arch">
          <OpponentPicker
            v-if="draft.format"
            ref="picker"
            :archetypes="catalog"
            :format-label="FORMATS[draft.format]"
            :value="archetypeValue"
            :error="errors.archetype ?? archetypeProblem ?? undefined"
            :creating="creating"
            label="Archetype"
            clear-label="Clear archetype"
            id-base="deck-arch"
            :allow-unknown="false"
            @select="selectArchetype"
            @clear="clearArchetype"
            @create="createNamed"
          >
            <p class="mt-help">
              Groups this deck with teammates' decks of the same archetype in results.
            </p>
          </OpponentPicker>
          <div v-else class="mt-field">
            <span class="mt-label">Archetype</span>
            <p class="mt-help">Choose a format first. Archetypes belong to one format.</p>
          </div>
          <!-- Always rendered, so the note is announced when its text appears (mockup 121). -->
          <p class="mt-help dk-note" role="status">{{ conflictNote }}</p>
        </div>

        <div v-if="editing" class="mt-alert mt-alert--info">
          <div class="mt-alert__body">
            <span
              >Renaming changes this deck's name everywhere, including on past matches. A new
              archetype applies to future matches only: past matches keep the archetype they were
              logged with.</span
            >
          </div>
        </div>
      </div>

      <div class="dk-actions" :inert="stale || undefined">
        <button
          ref="saveButton"
          class="mt-button mt-button--primary mt-button--block mt-button--save"
          type="submit"
          :aria-busy="saving || undefined"
        >
          <span v-if="saving" class="mt-spinner" aria-hidden="true"></span>{{ saveLabel }}
        </button>
        <template v-if="editing">
          <template v-if="canDelete">
            <button
              ref="deleteButton"
              class="mt-button mt-button--danger mt-button--block"
              type="button"
              :disabled="saving"
              @click="askDelete"
            >
              <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" /></svg
              >Delete deck
            </button>
          </template>
          <template v-else>
            <p v-if="deleteProblem" class="mt-help" role="status">{{ deleteProblem }}</p>
            <button
              ref="archiveButton"
              class="mt-button mt-button--secondary mt-button--block"
              type="button"
              :disabled="saving"
              :aria-busy="saving || undefined"
              @click="archive"
            >
              Archive deck
            </button>
            <p class="mt-help">
              Archiving hides the deck from the logger. Decks with matches can be archived but not
              deleted.
            </p>
          </template>
        </template>
      </div>
    </form>

    <dialog
      ref="deleteDialog"
      class="mt-sheet dk-sheet"
      role="alertdialog"
      aria-labelledby="deck-delete-title"
      aria-describedby="deck-delete-desc"
      @cancel.prevent="cancelDelete"
    >
      <div class="mt-sheet__header">
        <h2 id="deck-delete-title" class="mt-sheet__title">Delete “{{ deckName }}”?</h2>
      </div>
      <div class="dk-form">
        <p id="deck-delete-desc">
          This deck has no matches, so nothing else is lost. You can't undo this.
        </p>
        <div class="dk-actions">
          <button
            class="mt-button mt-button--danger mt-button--block"
            type="button"
            @click="confirmDelete"
          >
            Delete deck
          </button>
          <button
            ref="deleteCancel"
            class="mt-button mt-button--secondary mt-button--block"
            type="button"
            @click="cancelDelete"
          >
            Cancel
          </button>
        </div>
      </div>
    </dialog>

    <dialog
      ref="discardDialog"
      class="mt-sheet dk-sheet"
      role="alertdialog"
      aria-labelledby="deck-discard-title"
      aria-describedby="deck-discard-desc"
      @cancel.prevent="keepEditing"
    >
      <div class="mt-sheet__header">
        <h2 id="deck-discard-title" class="mt-sheet__title">Discard your changes?</h2>
      </div>
      <div class="dk-form">
        <p id="deck-discard-desc">
          {{
            editing
              ? `Your edits to “${deckName}” haven't been saved.`
              : "Your new deck hasn't been saved."
          }}
        </p>
        <div class="dk-actions">
          <button
            ref="keepEditingButton"
            class="mt-button mt-button--secondary mt-button--block"
            type="button"
            @click="keepEditing"
          >
            Keep editing
          </button>
          <button
            class="mt-button mt-button--danger mt-button--block"
            type="button"
            @click="discard"
          >
            Discard changes
          </button>
        </div>
      </div>
    </dialog>
  </dialog>
</template>

<style scoped>
.mt-field {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-2);
}
.mt-sheet {
  background: var(--mt-color-surface-raised);
  border: var(--mt-border-width) solid var(--mt-color-border);
  border-radius: var(--mt-radius-lg);
  box-shadow: var(--mt-shadow-raised);
}
.mt-sheet__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: var(--mt-control-height);
  padding: var(--mt-space-2) var(--mt-space-2) var(--mt-space-2) var(--mt-space-4);
  border-bottom: var(--mt-border-width) solid var(--mt-color-border);
}
.mt-sheet__title {
  font-size: var(--mt-text-md);
  font-weight: var(--mt-weight-semibold);
}
.mt-selection {
  display: flex;
  align-items: center;
  gap: var(--mt-space-2);
  min-height: var(--mt-control-height);
  padding: var(--mt-space-1) var(--mt-space-1) var(--mt-space-1) var(--mt-space-4);
  border-radius: var(--mt-radius-md);
  font-weight: var(--mt-weight-semibold);
}
.mt-selection__text {
  flex: 1;
  min-width: 0;
}
.mt-selection--unknown {
  background: var(--mt-color-surface-sunken);
  border: var(--mt-border-width) dashed var(--mt-color-border-strong);
}
.mt-input--invalid {
  border-color: var(--mt-color-danger) !important;
  border-width: var(--mt-border-width-strong) !important;
}
.dk-input {
  padding-left: var(--mt-space-3);
}
.mt-segmented--3 {
  grid-template-columns: repeat(3, 1fr);
}
.dk-form {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-5);
  padding: var(--mt-space-4);
}
.dk-actions {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-3);
}
.dk-fields {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-5);
}
/* The mockup's margin reset (see DecksPage): spacing comes from the flex gaps. */
.dk-sheet :is(h2, p) {
  margin: 0;
}
.dk-arch {
  display: flex;
  flex-direction: column;
}
.dk-note:empty {
  margin: 0;
}
.dk-note:not(:empty) {
  margin-top: var(--mt-space-2);
}
.dk-fields[inert] {
  opacity: 0.6;
}
/* The design system's sheet on a native modal <dialog>: a bottom sheet on mobile, and the same
   sheet centred as a modal dialog on desktop, over the overlay token (mockup 30). */
dialog.dk-sheet {
  position: fixed;
  inset: auto 0 0;
  width: 100%;
  max-width: none;
  max-height: 92vh;
  margin: 0;
  padding: 0;
  overflow: auto;
  color: inherit;
  border-radius: var(--mt-radius-lg) var(--mt-radius-lg) 0 0;
}
dialog.dk-sheet::backdrop {
  background: var(--mt-color-overlay);
}
@media (min-width: 960px) {
  dialog.dk-sheet {
    inset: var(--mt-space-10) auto auto 50%;
    width: 480px;
    transform: translateX(-50%);
    border-radius: var(--mt-radius-lg);
  }
}
</style>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { Archetype } from '../../../shared/contracts/archetypes'
import type { DraftOpponent } from '../../composables/useMatchDraft'
import FieldError from '../FieldError.vue'

const props = withDefaults(
  defineProps<{
    /** The chosen deck's format catalog, most-logged first. */
    archetypes: readonly Archetype[]
    formatLabel: string
    value: DraftOpponent | null
    error?: string | undefined
    /** An inline create is in flight: the typed name stays and Create can't be sent twice. */
    creating?: boolean
    /** Reused by the deck sheet, which names the field "Archetype" and has no Unknown option. */
    label?: string
    clearLabel?: string
    idBase?: string
    allowUnknown?: boolean
    /** The results filters only choose existing archetypes, so they turn Create off. */
    allowCreate?: boolean
    placeholder?: string | undefined
  }>(),
  {
    error: undefined,
    label: 'Opponent archetype',
    clearLabel: 'Clear opponent',
    idBase: 'opp',
    allowUnknown: true,
    allowCreate: true,
    placeholder: undefined,
  },
)
const emit = defineEmits<{
  select: [opponent: DraftOpponent]
  clear: []
  /** Create this name for the whole team (the page calls the API, then selects the result). */
  create: [displayName: string]
}>()

const input = ref<HTMLInputElement | null>(null)
const query = ref('')
const expanded = ref(false)
const active = ref(0)

// Merged aliases report as their canonical archetype, so only canonical ones are offered.
const canonical = computed(() => props.archetypes.filter((a) => a.id === a.canonicalId))
const matches = computed(() => {
  const q = query.value.trim().toLowerCase()
  const shown = q
    ? canonical.value.filter((a) => a.displayName.toLowerCase().includes(q))
    : canonical.value
  return shown.map((a) => ({ archetype: a, ...parts(a.displayName) }))
})
const id = (part: string) => `${props.idBase}-${part}`
const optionId = (i: number) => id(`option-${i}`)

/** Offer to create the typed name when no archetype has exactly that name (trimmed, any case). */
const createName = computed(() => query.value.trim())
const showCreate = computed(
  () =>
    props.allowCreate &&
    !!createName.value &&
    !canonical.value.some(
      (a) => a.displayName.trim().toLowerCase() === createName.value.toLowerCase(),
    ),
)
const optionCount = computed(() => matches.value.length + (showCreate.value ? 1 : 0))

/** Splits a name around the typed text so it can be highlighted. */
function parts(name: string) {
  const q = query.value.trim()
  const at = q ? name.toLowerCase().indexOf(q.toLowerCase()) : -1
  return at < 0
    ? { before: name, hit: '', after: '' }
    : {
        before: name.slice(0, at),
        hit: name.slice(at, at + q.length),
        after: name.slice(at + q.length),
      }
}

function openList() {
  expanded.value = true
  active.value = 0
}
// Focus moved here by the page (after a save or an error) shouldn't pop the list open.
let quietFocus = false
function onFocus() {
  if (quietFocus) quietFocus = false
  else openList()
}
// The input is swapped for the chip once chosen, so focus moves to the chip's Clear button.
const clearButton = ref<HTMLButtonElement | null>(null)
let refocus = false
watch(
  () => props.value,
  async (value) => {
    if (!value || !refocus) return
    refocus = false
    await nextTick()
    clearButton.value?.focus()
  },
)
function pick(opponent: DraftOpponent) {
  refocus = true
  emit('select', opponent)
  query.value = ''
  expanded.value = false
}
function choose(archetype: Archetype) {
  pick({ kind: 'known', archetype: { id: archetype.id, displayName: archetype.displayName } })
}
function create() {
  if (props.creating) return
  refocus = true // once the page selects the new archetype, focus moves to Clear
  expanded.value = false
  emit('create', createName.value) // the query stays, so a failed create keeps the name
}
function onKey(event: KeyboardEvent) {
  const last = Math.max(optionCount.value - 1, 0)
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    if (!expanded.value) return openList()
    const step = event.key === 'ArrowDown' ? 1 : -1
    active.value = Math.min(Math.max(active.value + step, 0), last)
  } else if (event.key === 'Enter') {
    event.preventDefault() // Enter here chooses an archetype; it never submits the match
    if (!expanded.value) return
    const match = matches.value[active.value]
    if (match) choose(match.archetype)
    else if (showCreate.value && active.value === matches.value.length) create()
  } else if (event.key === 'Escape' && expanded.value) {
    // Esc closes only the list, not a modal sheet around it.
    event.preventDefault()
    event.stopPropagation()
    expanded.value = false
  }
}
watch(active, async (i) => {
  await nextTick()
  document.getElementById(optionId(i))?.scrollIntoView?.({ block: 'nearest' })
})
async function clear() {
  emit('clear')
  await nextTick()
  input.value?.focus()
}
defineExpose({
  focus: () => {
    quietFocus = true
    input.value?.focus()
  },
})
</script>

<template>
  <div v-if="value" class="mt-field" role="group" :aria-labelledby="id('label')">
    <span :id="id('label')" class="mt-label">{{ label }}</span>
    <div class="mt-selection" :class="{ 'mt-selection--unknown': value.kind === 'unknown' }">
      <span class="mt-selection__text">{{
        value.kind === 'known' ? value.archetype.displayName : 'Unknown archetype'
      }}</span>
      <button
        ref="clearButton"
        class="mt-icon-button"
        type="button"
        :aria-label="clearLabel"
        @click="clear"
      >
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
    </div>
    <slot />
  </div>
  <div v-else class="mt-field">
    <label class="mt-label" :for="id('input')">{{ label }}</label>
    <div class="opp-anchor">
      <div class="mt-input-wrap">
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="11" cy="11" r="6" />
          <path d="m20 20-4.5-4.5" />
        </svg>
        <input
          :id="id('input')"
          ref="input"
          v-model="query"
          class="mt-input"
          :class="{ 'mt-input--invalid': error }"
          role="combobox"
          autocomplete="off"
          aria-autocomplete="list"
          :aria-controls="id('list')"
          :aria-expanded="expanded"
          :aria-activedescendant="expanded && optionCount ? optionId(active) : undefined"
          :aria-invalid="error ? 'true' : undefined"
          :aria-busy="creating || undefined"
          :aria-describedby="error ? id('error') : undefined"
          :placeholder="placeholder ?? `Search ${formatLabel} archetypes`"
          @focus="onFocus"
          @click="openList"
          @input="openList"
          @keydown="onKey"
          @blur="expanded = false"
        />
      </div>
      <ul
        v-show="expanded && optionCount > 0"
        :id="id('list')"
        class="mt-listbox opp-popover"
        role="listbox"
        :aria-label="`${formatLabel} archetypes`"
      >
        <li
          v-for="(m, i) in matches"
          :id="optionId(i)"
          :key="m.archetype.id"
          class="mt-option"
          :class="{ 'mt-option--active': i === active }"
          role="option"
          :aria-selected="i === active"
          @mousedown.prevent="choose(m.archetype)"
        >
          <span class="mt-option__text"
            >{{ m.before }}<mark v-if="m.hit">{{ m.hit }}</mark
            >{{ m.after }}</span
          >
        </li>
        <li
          v-if="showCreate"
          :id="optionId(matches.length)"
          class="mt-option mt-option--create"
          :class="{ 'mt-option--active': active === matches.length }"
          role="option"
          :aria-selected="active === matches.length"
          @mousedown.prevent="create"
        >
          <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
          <span class="mt-option__text"
            >Create “{{ createName }}”
            <span class="mt-option__sub"
              >Adds it to {{ formatLabel }} for the whole team</span
            ></span
          >
        </li>
      </ul>
    </div>
    <p
      v-if="expanded && query.trim() && !matches.length"
      class="mt-listbox__empty"
      :role="showCreate ? undefined : 'status'"
    >
      No {{ formatLabel }} archetype matches “{{ query.trim() }}”.
    </p>
    <FieldError v-if="error" :id="id('error')">{{ error }}</FieldError>
    <slot />
    <button
      v-if="allowUnknown"
      class="mt-button mt-button--tertiary mt-unknown-link"
      type="button"
      @click="pick({ kind: 'unknown' })"
    >
      Don't know? Mark as Unknown
    </button>
  </div>
</template>

<style scoped>
.mt-field {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-2);
}
.mt-listbox {
  list-style: none;
  margin: 0;
  padding: var(--mt-space-1) 0;
}
.mt-option {
  display: flex;
  align-items: center;
  gap: var(--mt-space-3);
  min-height: var(--mt-control-height);
  padding: var(--mt-space-2) var(--mt-space-4);
  cursor: pointer;
}
.mt-option__text {
  flex: 1;
  min-width: 0;
}
.mt-option__sub {
  display: block;
  font-size: var(--mt-text-sm);
  color: var(--mt-color-text-muted);
}
.mt-option[aria-selected='true'] {
  font-weight: var(--mt-weight-semibold);
}
.mt-option--active {
  background: var(--mt-color-accent-soft);
  box-shadow: inset 3px 0 0 var(--mt-color-accent);
}
.mt-option__check {
  color: var(--mt-color-accent-text);
}
.mt-option--create {
  color: var(--mt-color-accent-text);
  font-weight: var(--mt-weight-semibold);
  border-top: var(--mt-border-width) solid var(--mt-color-border);
}
.mt-listbox__empty {
  padding: var(--mt-space-3) var(--mt-space-4) var(--mt-space-1);
  font-size: var(--mt-text-sm);
  color: var(--mt-color-text-muted);
}
mark {
  background: none;
  color: inherit;
  font-weight: var(--mt-weight-bold);
  text-decoration: underline;
  text-underline-offset: 2px;
}
.mt-selection {
  display: flex;
  align-items: center;
  gap: var(--mt-space-2);
  min-height: var(--mt-control-height);
  padding: var(--mt-space-1) var(--mt-space-1) var(--mt-space-1) var(--mt-space-4);
  background: var(--mt-color-accent-soft);
  border: var(--mt-border-width) solid var(--mt-color-accent);
  border-radius: var(--mt-radius-md);
  font-weight: var(--mt-weight-semibold);
}
.mt-selection__text {
  flex: 1;
  min-width: 0;
}
.mt-selection--unknown {
  background: var(--mt-color-surface-sunken);
  border-style: dashed;
  border-color: var(--mt-color-border-strong);
}
.mt-unknown-link {
  align-self: flex-start;
}
.mt-input--invalid {
  border-color: var(--mt-color-danger) !important;
  border-width: var(--mt-border-width-strong) !important;
}
.mt-listbox {
  max-height: 40vh;
  overflow-y: auto;
}
.opp-anchor {
  position: relative;
}
/* The mockup's floating list card, over the fields below rather than pushing them down. */
.opp-popover {
  position: absolute;
  top: calc(100% + var(--mt-space-1));
  left: 0;
  right: 0;
  z-index: 2;
  background: var(--mt-color-surface-raised);
  border: var(--mt-border-width) solid var(--mt-color-border);
  border-radius: var(--mt-radius-lg);
  box-shadow: var(--mt-shadow-raised);
}
</style>

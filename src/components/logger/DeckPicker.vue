<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { FORMATS } from '../../../shared/contracts/common'
import type { Deck } from '../../../shared/contracts/decks'
import FieldError from '../FieldError.vue'

const props = defineProps<{
  decks: readonly Deck[]
  selected: Deck | null
  /** A deck was remembered but is archived or gone (FRONTEND_ARCHITECTURE §5): ask, don't pick. */
  unavailable: boolean
  /** Picking a deck in another format clears it, so the sheet says so. */
  opponentChosen: boolean
  error?: string | undefined
}>()
const emit = defineEmits<{ select: [deck: Deck] }>()

const dialog = ref<HTMLDialogElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const query = ref('')
const shown = computed(() => {
  const q = query.value.trim().toLowerCase()
  return q
    ? props.decks.filter((d) => `${d.name} ${d.archetype.displayName}`.toLowerCase().includes(q))
    : props.decks
})
const clearsOpponent = (deck: Deck) =>
  props.opponentChosen && !!props.selected && deck.format !== props.selected.format

async function open() {
  query.value = ''
  dialog.value?.showModal()
  await nextTick()
  const current = dialog.value?.querySelector<HTMLElement>('[aria-selected="true"]')
  const first = dialog.value?.querySelector<HTMLElement>('[role="option"]')
  ;(current ?? first ?? dialog.value?.querySelector<HTMLElement>('input, button'))?.focus()
}
function close() {
  dialog.value?.close()
  trigger.value?.focus()
}
function choose(deck: Deck) {
  emit('select', deck)
  close()
}
/** Up and down move between options (listbox pattern); Enter or Space chooses. */
function onOptionKey(event: KeyboardEvent, deck: Deck) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    choose(deck)
  } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    event.preventDefault()
    const el = event.currentTarget as HTMLElement
    const target = {
      ArrowDown: el.nextElementSibling,
      ArrowUp: el.previousElementSibling,
      Home: el.parentElement?.firstElementChild,
      End: el.parentElement?.lastElementChild,
    }[event.key]
    ;(target as HTMLElement | null | undefined)?.focus()
  }
}
/** From the search box, ArrowDown enters the list. */
function onSearchKey(event: KeyboardEvent) {
  if (event.key !== 'ArrowDown') return
  event.preventDefault()
  dialog.value?.querySelector<HTMLElement>('[role="option"]')?.focus()
}
/** A click on the backdrop (outside the sheet's box) closes it. */
function onDialogClick(event: MouseEvent) {
  if (event.target === dialog.value) close()
}
</script>

<template>
  <div class="mt-field">
    <span id="deck-label" class="mt-label">Your deck</span>
    <button
      ref="trigger"
      type="button"
      class="mt-deck-picker"
      :class="{ 'mt-deck-picker--empty': !selected, 'mt-deck-picker--invalid': error }"
      aria-haspopup="dialog"
      aria-labelledby="deck-label deck-value"
      :aria-describedby="error ? 'deck-error' : undefined"
      @click="open"
    >
      <span id="deck-value" class="mt-deck-picker__body">
        <template v-if="selected">
          <span class="mt-deck-picker__name">{{ selected.name }}</span><span class="mt-sr-only"
            >,
          </span>
          <span class="mt-deck-picker__meta"
            ><span class="mt-badge">{{ FORMATS[selected.format] }}</span>
            {{ selected.archetype.displayName }}</span
          >
        </template>
        <template v-else>
          <span class="mt-deck-picker__name">Choose a deck</span
          ><span v-if="unavailable" class="mt-sr-only">. </span>
          <span v-if="unavailable" class="mt-deck-picker__meta">Your last deck was archived.</span>
        </template>
      </span>
      <span class="mt-deck-picker__action" aria-hidden="true">{{
        selected ? 'Change' : 'Choose'
      }}</span>
    </button>
    <FieldError v-if="error" id="deck-error">{{ error }}</FieldError>

    <dialog
      ref="dialog"
      class="mt-sheet"
      aria-labelledby="deck-sheet-title"
      @cancel.prevent="close"
      @click="onDialogClick"
    >
      <div class="mt-sheet__header">
        <h3 id="deck-sheet-title" class="mt-sheet__title">Choose your deck</h3>
        <button type="button" class="mt-icon-button" aria-label="Close" @click="close">
          <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </div>
      <div v-if="decks.length > 6" class="mt-sheet__search">
        <input
          v-model="query"
          class="mt-input"
          type="search"
          aria-label="Search your decks"
          placeholder="Search your decks"
          @keydown="onSearchKey"
        />
      </div>
      <ul class="mt-listbox" role="listbox" aria-label="Your active decks">
        <li
          v-for="deck in shown"
          :key="deck.id"
          class="mt-option"
          :class="{ 'mt-option--active': deck.id === selected?.id }"
          role="option"
          tabindex="-1"
          :aria-selected="deck.id === selected?.id"
          @click="choose(deck)"
          @keydown="onOptionKey($event, deck)"
        >
          <span class="mt-option__text">
            {{ deck.name }}
            <span class="mt-option__sub"
              >{{ deck.archetype.displayName
              }}{{ clearsOpponent(deck) ? ' · picking this clears the opponent' : '' }}</span
            >
          </span>
          <span class="mt-badge">{{ FORMATS[deck.format] }}</span>
          <svg
            v-if="deck.id === selected?.id"
            class="mt-icon mt-option__check"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path d="M4 12.5 9.5 18 20 6.5" />
          </svg>
        </li>
      </ul>
      <p v-if="!shown.length" class="mt-listbox__empty" role="status">
        {{ decks.length ? `No decks match “${query.trim()}”.` : 'You have no active decks.' }}
      </p>
      <div class="mt-sheet__footer">
        <RouterLink to="/decks" class="mt-button mt-button--tertiary">Manage decks</RouterLink>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.mt-field {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-2);
}
.mt-deck-picker {
  display: flex;
  align-items: center;
  gap: var(--mt-space-3);
  width: 100%;
  min-height: 60px;
  padding: var(--mt-space-2) var(--mt-space-3) var(--mt-space-2) var(--mt-space-4);
  background: var(--mt-color-surface);
  border: var(--mt-border-width) solid var(--mt-color-border-strong);
  border-radius: var(--mt-radius-md);
  text-align: left;
  cursor: pointer;
}
.mt-deck-picker__body {
  flex: 1;
  min-width: 0;
}
.mt-deck-picker__name {
  display: block;
  font-weight: var(--mt-weight-semibold);
  font-size: var(--mt-text-lg);
  line-height: var(--mt-leading-tight);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mt-deck-picker__meta {
  display: flex;
  gap: var(--mt-space-2);
  align-items: center;
  margin-top: var(--mt-space-1);
  font-size: var(--mt-text-sm);
  color: var(--mt-color-text-muted);
}
.mt-deck-picker__action {
  font-size: var(--mt-text-sm);
  font-weight: var(--mt-weight-semibold);
  color: var(--mt-color-accent-text);
}
.mt-deck-picker--empty {
  border-style: dashed;
  border-width: var(--mt-border-width-strong);
}
.mt-deck-picker--invalid {
  border-color: var(--mt-color-danger) !important;
  border-width: var(--mt-border-width-strong) !important;
}
.mt-sheet {
  background: var(--mt-color-surface-raised);
  border: var(--mt-border-width) solid var(--mt-color-border);
  border-radius: var(--mt-radius-lg);
  box-shadow: var(--mt-shadow-raised);
  overflow: hidden;
}
.mt-sheet__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--mt-space-2) var(--mt-space-2) var(--mt-space-2) var(--mt-space-4);
  border-bottom: var(--mt-border-width) solid var(--mt-color-border);
}
.mt-sheet__title {
  font-size: var(--mt-text-md);
  font-weight: var(--mt-weight-semibold);
}
.mt-sheet__search {
  padding: var(--mt-space-3) var(--mt-space-4);
}
.mt-sheet__footer {
  padding: var(--mt-space-1) var(--mt-space-2);
  border-top: var(--mt-border-width) solid var(--mt-color-border);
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
.mt-listbox__empty {
  padding: var(--mt-space-3) var(--mt-space-4) var(--mt-space-1);
  font-size: var(--mt-text-sm);
  color: var(--mt-color-text-muted);
}
/* The mockup's sheet placement, on a native modal <dialog>: bottom sheet, then under the field. */
dialog.mt-sheet {
  position: fixed;
  inset: auto 0 0;
  width: 100%;
  max-width: none;
  max-height: 80vh;
  margin: 0;
  padding: 0;
  overflow: auto;
  border-radius: var(--mt-radius-lg) var(--mt-radius-lg) 0 0;
}
dialog.mt-sheet::backdrop {
  background: var(--mt-color-overlay);
}
@media (min-width: 960px) {
  dialog.mt-sheet {
    inset: 192px auto auto
      calc(
        var(--mt-sidebar-width) + (100% - var(--mt-sidebar-width) - var(--mt-content-narrow)) / 2 +
          var(--mt-space-4)
      );
    width: calc(var(--mt-content-narrow) - 2 * var(--mt-space-4));
    border-radius: var(--mt-radius-lg);
  }
}
</style>

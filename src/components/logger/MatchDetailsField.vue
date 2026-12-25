<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import {
  PLATFORMS,
  platformSchema,
  PLAY_CONTEXTS,
  PLAY_DRAW,
  playContextSchema,
  playDrawSchema,
} from '../../../shared/contracts/common'
import type { MatchDetails, useMatchDraft } from '../../composables/useMatchDraft'
import { onRadioGroupKey } from '../../lib/radio'
import { detailLabels } from '../../lib/results'
import FieldError from '../FieldError.vue'

/** The collapsible optional details (mockup 545). */
const props = defineProps<{
  draft: ReturnType<typeof useMatchDraft>
  errors: Record<keyof MatchDetails, string | undefined>
}>()
const open = defineModel<boolean>('open', { required: true })

const NOT_SET = { '': 'Not set' }
const { setDetails } = props.draft
const GROUPS = [
  {
    key: 'platform',
    label: 'Platform',
    options: { ...NOT_SET, ...PLATFORMS },
    choose: (v: string) => setDetails({ platform: platformSchema.safeParse(v).data ?? null }),
  },
  {
    key: 'playContext',
    label: 'Play context',
    options: { ...NOT_SET, ...PLAY_CONTEXTS },
    choose: (v: string) => setDetails({ playContext: playContextSchema.safeParse(v).data ?? null }),
  },
  {
    key: 'playDraw',
    label: 'Play or draw (game 1)',
    options: { ...NOT_SET, ...PLAY_DRAW },
    choose: (v: string) => setDetails({ playDraw: playDrawSchema.safeParse(v).data ?? null }),
  },
] as const

const chosen = computed(() => detailLabels(props.draft.details.value).join(', '))

// The toggle is another element once something is set, so focus follows it.
const toggleButton = ref<HTMLButtonElement | null>(null)
async function toggle() {
  open.value = !open.value
  await nextTick()
  toggleButton.value?.focus()
}
async function clear() {
  props.draft.clearDetails()
  await nextTick()
  toggleButton.value?.focus()
}
</script>

<template>
  <div v-if="chosen && !open" class="mt-field" role="group" aria-labelledby="details-label">
    <span id="details-label" class="mt-label">Details <span class="mt-help">(optional)</span></span>
    <div class="mt-selection md-chip">
      <button
        ref="toggleButton"
        class="md-chip__open"
        type="button"
        aria-expanded="false"
        aria-controls="details-panel"
        @click="toggle"
      >
        <span class="mt-selection__text"
          ><span class="mt-sr-only">Change details: </span>{{ chosen
          }}<template v-if="draft.carried.value"
            >{{ ' ' }}<span class="mt-option__sub">Same as your last match</span></template
          ></span
        ><svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg></button
      ><button class="mt-icon-button" type="button" aria-label="Clear details" @click="clear">
        <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
    </div>
    <div id="details-panel" hidden></div>
  </div>
  <div v-else class="mt-field">
    <button
      ref="toggleButton"
      class="mt-disclosure"
      type="button"
      :aria-expanded="open"
      aria-controls="details-panel"
      @click="toggle"
    >
      <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
        <path :d="open ? 'm6 15 6-6 6 6' : 'M12 5v14M5 12h14'" /></svg
      >{{ open ? 'Details' : 'Add details' }} <span class="mt-help">(optional)</span>
    </button>
    <div v-if="open" id="details-panel" class="mx-card" role="group" aria-label="Details">
      <p v-if="draft.carried.value" class="mt-help">
        Platform and play context are the same as your last match. Change them if this match was
        different.
      </p>
      <div v-for="g in GROUPS" :key="g.key" class="mt-field">
        <span :id="`details-${g.key}-label`" class="mt-label">{{ g.label }}</span>
        <div
          class="mt-segmented"
          :class="{ 'md-seg3': g.key === 'playDraw' }"
          role="radiogroup"
          :aria-labelledby="`details-${g.key}-label`"
          :aria-invalid="errors[g.key] ? 'true' : undefined"
          :aria-describedby="errors[g.key] ? `details-${g.key}-error` : undefined"
          @keydown="
            onRadioGroupKey(
              $event,
              Object.keys(g.options),
              draft.details.value[g.key] ?? '',
              g.choose,
            )
          "
        >
          <button
            v-for="(label, value) in g.options"
            :key="value"
            class="mt-segmented__option"
            type="button"
            role="radio"
            :data-value="value"
            :aria-checked="(draft.details.value[g.key] ?? '') === value"
            :tabindex="(draft.details.value[g.key] ?? '') === value ? 0 : -1"
            @click="g.choose(value)"
          >
            {{ label }}
          </button>
        </div>
        <FieldError v-if="errors[g.key]" :id="`details-${g.key}-error`">{{
          errors[g.key]
        }}</FieldError>
      </div>
    </div>
    <div v-else id="details-panel" hidden></div>
  </div>
</template>

<style scoped>
.mt-field {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-2);
}
.mt-field p {
  margin: 0;
}
.mt-disclosure {
  align-self: flex-start;
}
.md-seg3 {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.md-seg3 .mt-segmented__option {
  padding-inline: 2px;
}
.md-chip {
  padding-left: 0;
}
.md-chip .mt-option__sub {
  font-weight: var(--mt-weight-regular);
}
.md-chip__open {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--mt-space-2);
  min-height: var(--mt-touch-min);
  padding: 0 0 0 var(--mt-space-4);
  border: 0;
  background: transparent;
  color: inherit;
  font-weight: inherit;
  text-align: left;
  cursor: pointer;
}
</style>

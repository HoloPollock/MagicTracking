<script lang="ts">
import { MEMBER_NAME_MAX, memberNameSchema } from '../../shared/contracts/common'

/** The contract's rule (trimmed, 1–40) in the mockups' words; null when the name is fine. */
export function memberNameError(value: string): string | null {
  const issue = memberNameSchema.safeParse(value).error?.issues[0]
  if (!issue) return null
  return issue.code === 'too_big'
    ? `Use ${MEMBER_NAME_MAX} characters or fewer.`
    : 'Enter your name.'
}
</script>

<script setup lang="ts">
import { ref } from 'vue'
import FieldError from './FieldError.vue'

/** "Your name on this team" (mockups 17 and 228). No maxlength: it would cut pasted text. */
defineProps<{ id: string; help: string; error: string | null }>()
const name = defineModel<string>({ required: true })
const input = ref<HTMLInputElement | null>(null)
defineExpose({ focus: () => input.value?.focus(), select: () => input.value?.select() })
</script>

<template>
  <div class="mt-field">
    <label class="mt-label" :for="id">Your name on this team</label>
    <input
      :id="id"
      ref="input"
      v-model="name"
      class="mt-input nf-input"
      :class="{ 'mt-input--invalid': error }"
      name="displayName"
      type="text"
      autocomplete="nickname"
      spellcheck="false"
      :aria-invalid="error ? 'true' : undefined"
      :aria-describedby="error ? `${id}-error ${id}-help` : `${id}-help`"
    />
    <FieldError v-if="error" :id="`${id}-error`">{{ error }}</FieldError>
    <p :id="`${id}-help`" class="mt-help">{{ help }}</p>
  </div>
</template>

<style scoped>
.mt-field {
  display: flex;
  flex-direction: column;
  gap: var(--mt-space-2);
}
.nf-input {
  padding-left: var(--mt-space-3);
}
.mt-field p {
  margin: 0;
}
</style>

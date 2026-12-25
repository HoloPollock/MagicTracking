<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { Season } from '../../../shared/contracts/seasons'
import type { Seasons } from '../../composables/useSeasons'
import { errorText } from '../../lib/errorText'
import AlertBox from '../AlertBox.vue'

const props = defineProps<{ seasons: Seasons; id: string }>()
const emit = defineEmits<{ reloaded: [latest: Season | undefined] }>()

const button = ref<HTMLButtonElement | null>(null)
onMounted(() => button.value?.focus())

const reloading = ref(false)
const failure = ref('')
async function reload() {
  if (reloading.value) return
  reloading.value = true
  failure.value = ''
  const result = await props.seasons.load()
  reloading.value = false
  if (result.ok)
    emit(
      'reloaded',
      props.seasons.seasons.value.find((s) => s.id === props.id),
    )
  else if (result.error) failure.value = `Couldn't reload. ${errorText(result.error)}`
}
</script>

<template>
  <AlertBox tone="warning" title="This season changed somewhere else">
    It was edited in another tab or by another admin after you opened it. <slot />
    <template #action>
      <span v-if="failure">{{ failure }}</span>
      <button
        ref="button"
        class="mt-button mt-button--primary"
        type="button"
        :aria-busy="reloading || undefined"
        @click="reload"
      >
        Reload latest version
      </button>
    </template>
  </AlertBox>
</template>

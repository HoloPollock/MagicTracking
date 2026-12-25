<script setup lang="ts">
import { nextTick, onMounted, ref, shallowRef } from 'vue'
import type { Season } from '../../../shared/contracts/seasons'
import { SEASON_GONE, type Seasons } from '../../composables/useSeasons'
import { mayHaveSaved } from '../../lib/api'
import { errorText } from '../../lib/errorText'
import { deleteEffect } from '../../lib/seasonChanges'
import AlertBox from '../AlertBox.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import StaleSeason from './StaleSeason.vue'

const props = defineProps<{ seasons: Seasons; season: Season }>()
const emit = defineEmits<{ close: []; deleted: [season: Season] }>()

const target = shallowRef(props.season)
/** Read once per version: a delete's own reload takes the season off the list before this closes. */
const effectNow = () => deleteEffect(target.value, props.seasons.inFormat(target.value.format))
const effect = ref(effectNow())

const dialog = ref<InstanceType<typeof ConfirmDialog> | null>(null)
onMounted(() => dialog.value?.open())

const deleting = ref(false)
const stale = ref(false)
const gone = ref(false)
const failure = ref('')

let unanswered = false
async function remove() {
  failure.value = ''
  deleting.value = true
  const result = await props.seasons.remove(target.value)
  deleting.value = false
  if (result.ok || (unanswered && result.error.code === 'not_found'))
    return emit('deleted', target.value)
  unanswered ||= mayHaveSaved(result.error)
  if (result.error.code === 'stale_edit') return void (stale.value = true)
  if (result.error.code === 'not_found') return showGone()
  failure.value = errorText(result.error)
}
async function showGone() {
  gone.value = true
  failure.value = SEASON_GONE
  await nextTick()
  dialog.value?.focusCancel()
}
async function onReloaded(latest: Season | undefined) {
  stale.value = false
  if (!latest) return showGone()
  target.value = latest
  effect.value = effectNow()
  await nextTick()
  dialog.value?.focusCancel()
}
</script>

<template>
  <ConfirmDialog
    id="season-delete"
    ref="dialog"
    :title="`Delete ${target.name}?`"
    :action="stale || gone ? null : deleting ? 'Deleting…' : 'Delete season'"
    :cancel="gone ? 'Close' : 'Cancel'"
    danger
    :busy="deleting"
    @confirm="remove"
    @close="emit('close')"
  >
    <template #problem>
      <StaleSeason v-if="stale" :id="target.id" :seasons="seasons" @reloaded="onReloaded"
        >Reload to see the latest version before you delete it.</StaleSeason
      >
      <AlertBox v-else-if="failure" tone="danger" title="Couldn't delete the season">{{
        failure
      }}</AlertBox>
    </template>
    <p>{{ effect }}</p>
    <p>
      Results regroup right away for everyone. Links to {{ target.name }} will say it no longer
      exists. No matches are deleted.
    </p>
  </ConfirmDialog>
</template>

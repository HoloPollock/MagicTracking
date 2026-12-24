import { computed, ref, watch } from 'vue'
import type { Archetype } from '../../shared/contracts/archetypes'
import type { Format } from '../../shared/contracts/common'
import { createArchetype, loadCatalog } from './useArchetypes'

/**
 * The archetype picker's list for one format, plus inline create (mockups 31 and 121): the server
 * returns the existing archetype for a known name. The logger, match edit and the deck sheet use it.
 */
export function useArchetypePicker(options: {
  format: () => Format | null | undefined
  /** What the field holds now; null when nothing is chosen. */
  chosen: () => unknown
  onCreated: (archetype: Archetype, created: boolean) => void
  loadFailedText: string
}) {
  const { format, chosen, onCreated, loadFailedText } = options
  const catalog = ref<readonly Archetype[]>([])
  const listLoaded = ref(false)
  const creating = ref(false)
  const listFailed = ref(false)
  const createFailed = ref(false)
  /** Only helps while the player still has to choose. */
  const problem = computed(() => {
    if (chosen()) return undefined
    if (createFailed.value)
      return "Couldn't create the archetype. Check your connection and try again."
    return listFailed.value ? loadFailedText : undefined
  })

  async function refresh(f: Format) {
    try {
      const list = await loadCatalog(f)
      if (format() !== f) return // ignore a superseded load
      catalog.value = list
      listLoaded.value = true
      listFailed.value = false
    } catch {
      if (format() === f) listFailed.value = true
    }
  }
  watch(
    format,
    (f) => {
      catalog.value = []
      listLoaded.value = false
      listFailed.value = false
      createFailed.value = false
      if (f) void refresh(f)
    },
    { immediate: true },
  )

  let changes = 0
  watch(chosen, () => {
    changes++
    createFailed.value = false
  })
  async function create(displayName: string) {
    const f = format()
    if (!f || creating.value) return
    creating.value = true
    createFailed.value = false
    // The picker and Save stay usable while this waits. Any change of choice since, including the
    // one a save makes by starting the next match, wins over this create.
    const before = changes
    try {
      const { archetype, created } = await createArchetype(f, displayName)
      if (format() !== f) return // never select another format's archetype
      if (changes === before) onCreated(archetype, created)
      void refresh(f) // only suggestions: selecting never waits for the list
    } catch {
      if (format() === f && changes === before) createFailed.value = true
    } finally {
      creating.value = false
    }
  }

  return { catalog, listLoaded, problem, creating, create }
}

import { ref } from 'vue'
import { onClearPrivateState } from './useSession'

/** The team just joined, for the logger's welcome (mockup 17). Gone once they start logging. */
export const welcomeTeam = ref<string | null>(null)
onClearPrivateState(() => (welcomeTeam.value = null))

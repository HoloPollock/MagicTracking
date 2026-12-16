import { ref } from 'vue'
import { onClearTeamState } from './useSession'

/** The team just joined, for the logger's welcome (mockup 17). Gone once they start logging. */
export const welcomeTeam = ref<string | null>(null)
onClearTeamState(() => (welcomeTeam.value = null))

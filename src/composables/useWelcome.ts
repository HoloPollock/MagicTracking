import { ref } from 'vue'
import { onClearPrivateState, onClearTeamState } from './useSession'

/** The team just joined, for the logger's welcome (mockup 17). Gone once they start logging. */
export const welcomeTeam = ref<string | null>(null)
onClearTeamState(() => (welcomeTeam.value = null))

/**
 * The team the viewer just created, for its first visit (mockup 441 `new-team`). Keyed by team, as
 * the switch into it clears team state; gone after its first saved match, on leaving the logger,
 * or on sign-out.
 */
export const newTeam = ref<{ teamId: string; name: string } | null>(null)
onClearPrivateState(() => (newTeam.value = null))

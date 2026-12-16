import { defineHandler } from 'nitro/h3'
import { preferencesRequestSchema } from '../../../../../../shared/contracts/bootstrap'
import { setLastDeck } from '../../../../../services/decks'
import { readJsonBody } from '../../../../../utils/validate'
import { requireViewer } from '../../../../../utils/viewer'

/** PATCH /api/v1/teams/:teamId/me/preferences: remember the caller's own active deck; 204. */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  const { lastDeckId } = await readJsonBody(event, preferencesRequestSchema)
  await setLastDeck(db, viewer, lastDeckId)
  return new Response(null, { status: 204 })
})

import { defineHandler } from 'nitro/h3'
import { listDecks } from '../../../../services/decks'
import { requireViewer } from '../../../../utils/viewer'

/** GET /api/v1/teams/:teamId/decks: every deck in the viewer's team (#93). */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  return listDecks(db, viewer)
})

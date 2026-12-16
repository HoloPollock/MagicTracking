import { defineHandler, getRouterParam } from 'nitro/h3'
import { deleteDeck } from '../../../../../services/decks'
import { requireViewer } from '../../../../../utils/viewer'

/** DELETE /api/v1/teams/:teamId/decks/:id: 204, or 409 `in_use` for a deck with matches. */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  await deleteDeck(db, viewer, getRouterParam(event, 'id') ?? '')
  return new Response(null, { status: 204 })
})

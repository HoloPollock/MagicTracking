import { defineHandler, getRouterParam } from 'nitro/h3'
import { patchDeckRequestSchema } from '../../../../../../shared/contracts/decks'
import { patchDeck } from '../../../../../services/decks'
import { readJsonBody } from '../../../../../utils/validate'
import { requireViewer } from '../../../../../utils/viewer'

/** PATCH /api/v1/teams/:teamId/decks/:id: edit or archive the caller's own deck; stale version → 409. */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  const input = await readJsonBody(event, patchDeckRequestSchema)
  return patchDeck(db, viewer, getRouterParam(event, 'id') ?? '', input)
})

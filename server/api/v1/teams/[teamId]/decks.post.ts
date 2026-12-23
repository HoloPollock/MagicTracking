import { defineHandler } from 'nitro/h3'
import { createDeckRequestSchema } from '../../../../../shared/contracts/decks'
import { createDeck } from '../../../../services/decks'
import { readJsonBody } from '../../../../utils/validate'
import { requireViewer } from '../../../../utils/viewer'

/**
 * POST /api/v1/teams/:teamId/decks: 201 with the new deck, owned by the caller. A retry with the
 * same `idempotencyKey` gets the deck it already made; a different body under it is 409.
 */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  const input = await readJsonBody(event, createDeckRequestSchema)
  const created = await createDeck(db, viewer, input)
  event.res.status = 201
  return created
})

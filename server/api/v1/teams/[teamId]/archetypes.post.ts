import { defineHandler } from 'nitro/h3'
import { createArchetypeRequestSchema } from '../../../../../shared/contracts/archetypes'
import { createArchetype } from '../../../../services/archetypes'
import { readJsonBody } from '../../../../utils/validate'
import { requireViewer } from '../../../../utils/viewer'

/** POST /api/v1/teams/:teamId/archetypes: 201 `{ created: true }`, or 200 with the existing exact match. */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  const input = await readJsonBody(event, createArchetypeRequestSchema)
  const result = await createArchetype(db, viewer, input)
  event.res.status = result.created ? 201 : 200
  return result
})

import { defineHandler, getRouterParam } from 'nitro/h3'
import { mergeArchetypeRequestSchema } from '../../../../../../../shared/contracts/archetypes'
import { mergeArchetype } from '../../../../../../services/archetypes'
import { readJsonBody } from '../../../../../../utils/validate'
import { requireViewer } from '../../../../../../utils/viewer'

/** POST /api/v1/teams/:teamId/archetypes/:id/merge: an admin merges an archetype into another (#206). */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  const input = await readJsonBody(event, mergeArchetypeRequestSchema)
  return mergeArchetype(db, viewer, getRouterParam(event, 'id') ?? '', input)
})

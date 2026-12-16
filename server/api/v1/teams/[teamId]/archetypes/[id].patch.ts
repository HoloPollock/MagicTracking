import { defineHandler, getRouterParam } from 'nitro/h3'
import { renameArchetypeRequestSchema } from '../../../../../../shared/contracts/archetypes'
import { renameArchetype } from '../../../../../services/archetypes'
import { readJsonBody } from '../../../../../utils/validate'
import { requireViewer } from '../../../../../utils/viewer'

/** PATCH /api/v1/teams/:teamId/archetypes/:id: an admin renames an archetype (#206). */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  const input = await readJsonBody(event, renameArchetypeRequestSchema)
  return renameArchetype(db, viewer, getRouterParam(event, 'id') ?? '', input)
})

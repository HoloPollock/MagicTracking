import { defineHandler } from 'nitro/h3'
import { updateNameRequestSchema } from '../../../../../../shared/contracts/bootstrap'
import { renameSelf } from '../../../../../services/members'
import { readJsonBody } from '../../../../../utils/validate'
import { requireViewer } from '../../../../../utils/viewer'

/** PATCH /api/v1/teams/:teamId/me/name: the caller renames their own membership; 200 with the viewer. */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  const { displayName } = await readJsonBody(event, updateNameRequestSchema)
  return renameSelf(db, viewer, displayName)
})

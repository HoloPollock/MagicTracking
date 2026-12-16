import { defineHandler, getQuery } from 'nitro/h3'
import { listArchetypesQuerySchema } from '../../../../../shared/contracts/archetypes'
import { listAdminArchetypes, listArchetypes } from '../../../../services/archetypes'
import { AppError, fieldError } from '../../../../utils/errors'
import { requireViewer } from '../../../../utils/viewer'

/**
 * GET /api/v1/teams/:teamId/archetypes?format=: one format's canonical catalog for the viewer's team (#93);
 * `&view=admin` is the admin catalog (#206), 403 for anyone else.
 */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  // Only `format` and `view` are read, so an unrelated parameter (a cache-buster) is not blamed.
  const { format, view } = getQuery(event)
  const query = listArchetypesQuerySchema.safeParse({ format, view })
  if (!query.success) {
    if (query.error.issues.some((i) => i.path[0] === 'format')) {
      const message = 'Choose modern, standard, or pioneer.'
      throw new AppError('validation_failed', message, {
        fieldErrors: { format: [{ code: 'invalid_format', message }] },
      })
    }
    throw fieldError('view', 'invalid_view', 'Leave view out, or use view=admin.')
  }
  return query.data.view === 'admin'
    ? listAdminArchetypes(db, viewer, query.data.format)
    : listArchetypes(db, viewer, query.data.format)
})

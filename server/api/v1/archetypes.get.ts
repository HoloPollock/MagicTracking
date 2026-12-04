import { defineHandler, getQuery } from 'nitro/h3'
import { listArchetypesQuerySchema } from '../../../shared/contracts/archetypes'
import { listArchetypes } from '../../services/archetypes'
import { AppError } from '../../utils/errors'
import { requireViewer } from '../../utils/viewer'

/** GET /api/v1/archetypes?format=: one format's canonical catalog for the viewer's team (#93). */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  // Only `format` is read, so an unrelated parameter (a cache-buster) is not blamed on it.
  const query = listArchetypesQuerySchema.safeParse({ format: getQuery(event).format })
  if (!query.success) {
    const message = 'Choose modern, standard, or pioneer.'
    throw new AppError('validation_failed', message, {
      fieldErrors: { format: [{ code: 'invalid_format', message }] },
    })
  }
  return listArchetypes(db, viewer, query.data.format)
})

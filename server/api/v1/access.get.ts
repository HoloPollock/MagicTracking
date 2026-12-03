import { defineHandler } from 'nitro/h3'
import { getCurrentUser } from '../../auth'
import { readAccess } from '../../services/access'
import { AppError } from '../../utils/errors'

/** GET /api/v1/access: why a signed-in user does or does not have team access (#109). */
export default defineHandler(async (event) => {
  const user = await getCurrentUser(event.req)
  if (!user) throw new AppError('unauthenticated', 'Sign in to continue.')
  const { db } = await import('../../db/client')
  return readAccess(db, user.id)
})

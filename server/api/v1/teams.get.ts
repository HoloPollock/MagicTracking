import { defineHandler } from 'nitro/h3'
import { getCurrentUser } from '../../auth'
import { listTeams } from '../../services/teams'
import { AppError } from '../../utils/errors'

/** GET /api/v1/teams: the caller's own active teams and the global flags (MULTI_TEAM §7). */
export default defineHandler(async (event) => {
  const user = await getCurrentUser(event.req)
  if (!user) throw new AppError('unauthenticated', 'Sign in to continue.')
  const { db } = await import('../../db/client')
  return listTeams(db, user.id)
})

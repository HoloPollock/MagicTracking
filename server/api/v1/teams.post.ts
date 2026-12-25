import { defineHandler } from 'nitro/h3'
import { createTeamRequestSchema } from '../../../shared/contracts/teams'
import { getCurrentUser } from '../../auth'
import { createTeam } from '../../services/teams'
import { AppError } from '../../utils/errors'
import { readJsonBody } from '../../utils/validate'

/** POST /api/v1/teams: 201 with the new team, the caller its admin. */
export default defineHandler(async (event) => {
  const user = await getCurrentUser(event.req)
  if (!user) throw new AppError('unauthenticated', 'Sign in to continue.')
  const { db } = await import('../../db/client')
  const input = await readJsonBody(event, createTeamRequestSchema, 1024)
  const created = await createTeam(db, user.id, input)
  event.res.status = 201
  return created
})

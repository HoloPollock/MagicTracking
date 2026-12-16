import { defineHandler } from 'nitro/h3'
import { createMatchRequestSchema } from '../../../../../shared/contracts/matches'
import { getCurrentUser } from '../../../../auth'
import { createMatch } from '../../../../services/matches'
import { AppError } from '../../../../utils/errors'
import { readJsonBody } from '../../../../utils/validate'
import { pathTeamId } from '../../../../utils/viewer'

/**
 * POST /api/v1/teams/:teamId/matches: 201 with the saved match. An identical retry with the same
 * `idempotencyKey` returns the original 201; a different body with that key is 409.
 */
export default defineHandler(async (event) => {
  const user = await getCurrentUser(event.req)
  if (!user) throw new AppError('unauthenticated', 'Sign in to continue.')
  const input = await readJsonBody(event, createMatchRequestSchema)
  const { db } = await import('../../../../db/client')
  const saved = await createMatch(db, user, pathTeamId(event), input)
  event.res.status = 201
  return saved
})

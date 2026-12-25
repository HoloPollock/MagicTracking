import { defineHandler } from 'nitro/h3'
import { timeZoneSettingSchema } from '../../../../../shared/contracts/seasons'
import { requireFlag } from '../../../../services/flags'
import { setTimeZone } from '../../../../services/seasons'
import { readJsonBody } from '../../../../utils/validate'
import { requireViewer } from '../../../../utils/viewer'

/** PUT /api/v1/teams/:teamId/time-zone: an admin sets the zone that decides season dates (#647). */
export default defineHandler(async (event) => {
  const { db, viewer } = await requireViewer(event)
  await requireFlag(db, viewer, 'seasons')
  return setTimeZone(db, viewer, await readJsonBody(event, timeZoneSettingSchema))
})

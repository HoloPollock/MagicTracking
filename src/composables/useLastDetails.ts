import { z } from 'zod'
import { platformSchema, playContextSchema } from '../../shared/contracts/common'
import { localStore } from '../lib/storage'
import { onClearPrivateState } from './useSession'

const PREFIX = 'mt:last-details:'
const MAX_AGE_MS = 12 * 60 * 60 * 1000
const lastDetailsSchema = z.object({
  platform: platformSchema.nullable(),
  playContext: playContextSchema.nullable(),
  savedAt: z.number(),
})
/** What the last saved match recorded, to carry over to the next one (mockup 545). */
export type LastDetails = z.infer<typeof lastDetailsSchema>

onClearPrivateState(() => localStore.removeByPrefix(PREFIX))

export const isRecent = ({ savedAt }: LastDetails) => Date.now() - savedAt <= MAX_AGE_MS

export function readLastDetails(membershipId: string): LastDetails | null {
  try {
    const last = lastDetailsSchema.parse(JSON.parse(localStore.get(PREFIX + membershipId) ?? ''))
    return isRecent(last) ? last : null
  } catch {
    return null
  }
}

export function rememberDetails(
  membershipId: string,
  { platform, playContext }: Omit<LastDetails, 'savedAt'>,
): LastDetails {
  const last = { platform, playContext, savedAt: Date.now() }
  localStore.set(PREFIX + membershipId, JSON.stringify(last))
  return last
}

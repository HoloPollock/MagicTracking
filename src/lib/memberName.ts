import { MEMBER_NAME_MAX, memberNameSchema } from '../../shared/contracts/common'

/** The contract's rule (trimmed, 1–40) in the mockups' words; null when the name is fine. */
export function memberNameError(value: string): string | null {
  const issue = memberNameSchema.safeParse(value).error?.issues[0]
  if (!issue) return null
  return issue.code === 'too_big'
    ? `Use ${MEMBER_NAME_MAX} characters or fewer.`
    : 'Enter your name.'
}

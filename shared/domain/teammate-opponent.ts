import type { FieldErrors } from '../contracts/errors'

export const OPPONENT_MEMBER_SELF = 'opponent_member_self'

/**
 * The pure part of the teammate-opponent rule (#411): a player can't name themself as the teammate
 * they played. Returns field errors for the `validation_failed` envelope, or null when valid.
 *
 * The persistence ticket (#419) adds the server-side check this can't do without the DB: the id
 * must be a membership of the reporter's team (former members included, like report filters);
 * anything else is the same `validation_failed` error on field `opponentMember`.
 */
export function validateOpponentMember(
  reporterMembershipId: string,
  opponentMember: string | undefined,
): FieldErrors | null {
  if (opponentMember !== reporterMembershipId) return null
  return {
    opponentMember: [
      { code: OPPONENT_MEMBER_SELF, message: 'Choose a teammate other than yourself.' },
    ],
  }
}

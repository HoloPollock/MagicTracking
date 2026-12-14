import type { FieldErrors } from '../contracts/errors'

export const OPPONENT_MEMBER_SELF = 'opponent_member_self'
/** The server-side check (#419): not an active member of the reporter's team. */
export const OPPONENT_MEMBER_INVALID = 'opponent_member_invalid'

/**
 * The pure part of the teammate-opponent rule (#411): a player can't name themself as the teammate
 * they played. Returns field errors for the `validation_failed` envelope, or null when valid.
 * Both ids must be canonical (lowercase, as Postgres returns them): the compare is exact.
 *
 * The server adds the check this can't do without the DB (#419): the id must be an active member of
 * the reporter's team, or, on an edit, the teammate already stored; anything else is
 * `OPPONENT_MEMBER_INVALID` on the same field.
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

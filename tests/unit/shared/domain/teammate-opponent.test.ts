import { describe, expect, it } from 'vitest'
import {
  OPPONENT_MEMBER_SELF,
  validateOpponentMember,
} from '../../../../shared/domain/teammate-opponent'

describe('validateOpponentMember', () => {
  it('accepts no teammate and another member', () => {
    expect(validateOpponentMember('m1', undefined)).toBeNull()
    expect(validateOpponentMember('m1', 'm2')).toBeNull()
  })

  it('rejects the reporter as their own teammate on field opponentMember', () => {
    expect(validateOpponentMember('m1', 'm1')).toEqual({
      opponentMember: [{ code: OPPONENT_MEMBER_SELF, message: expect.any(String) }],
    })
    // The frontend matches on this wire value.
    expect(OPPONENT_MEMBER_SELF).toBe('opponent_member_self')
  })
})

import { describe, expect, it } from 'vitest'
import { createTeamRequestSchema } from '../../../../shared/contracts/teams'

describe('createTeamRequestSchema', () => {
  it('trims both names and accepts 1–40 characters', () => {
    expect(createTeamRequestSchema.parse({ name: ' Testing ', displayName: ' Me ' })).toEqual({
      name: 'Testing',
      displayName: 'Me',
    })
    const max = 'x'.repeat(40)
    expect(createTeamRequestSchema.safeParse({ name: max, displayName: max }).success).toBe(true)
  })

  it('refuses blank or too-long names, and any other field', () => {
    for (const body of [
      { name: '   ', displayName: 'Me' },
      { name: 'x'.repeat(41), displayName: 'Me' },
      { name: 'Team', displayName: '' },
      { name: 'Team', displayName: 'x'.repeat(41) },
      { name: 'Team' },
      { name: 'Team', displayName: 'Me', createdByUserId: 'someone' },
    ]) {
      expect(createTeamRequestSchema.safeParse(body).success).toBe(false)
    }
  })
})

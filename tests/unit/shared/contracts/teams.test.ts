import { describe, expect, it } from 'vitest'
import { createTeamRequestSchema, teamsResponseSchema } from '../../../../shared/contracts/teams'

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

describe('teamsResponseSchema.removedFrom (#477)', () => {
  const flags = { example: false, multiTeam: false, matchDetails: false, seasons: false }

  it('is a team name or null, and is always sent', () => {
    const named = { teams: [], flags, removedFrom: { teamName: 'Old team' } }
    expect(teamsResponseSchema.parse(named)).toEqual(named)
    expect(
      teamsResponseSchema.parse({ teams: [], flags, removedFrom: null }).removedFrom,
    ).toBeNull()
    expect(teamsResponseSchema.safeParse({ teams: [], flags }).success).toBe(false)
  })

  it('refuses anything beyond the name', () => {
    for (const removedFrom of [{}, { teamName: 'T', teamId: 'x' }, { teamName: 1 }, 'Old team']) {
      expect(teamsResponseSchema.safeParse({ teams: [], flags, removedFrom }).success).toBe(false)
    }
  })
})

import { describe, expect, it } from 'vitest'
import { resolveFlags, type FlagRow } from '../../../../shared/domain/resolve-flags'

const viewer = { teamId: 't1', membershipId: 'm1' }
const global = (enabled: boolean): FlagRow => ({
  key: 'example',
  teamId: null,
  membershipId: null,
  enabled,
})
const forTeam = (enabled: boolean, teamId = 't1'): FlagRow => ({
  key: 'example',
  teamId,
  membershipId: null,
  enabled,
})
const forMember = (enabled: boolean, membershipId = 'm1'): FlagRow => ({
  key: 'example',
  teamId: null,
  membershipId,
  enabled,
})

describe('resolveFlags', () => {
  it('is off for every declared flag when no row exists', () => {
    expect(resolveFlags([], viewer)).toEqual({
      example: false,
      multiTeam: false,
      matchDetails: false,
    })
  })

  it('uses the global row when nothing narrower exists', () => {
    expect(resolveFlags([global(true)], viewer)).toEqual({
      example: true,
      multiTeam: false,
      matchDetails: false,
    })
  })

  it('a team row beats the global row', () => {
    expect(resolveFlags([global(true), forTeam(false)], viewer).example).toBe(false)
    expect(resolveFlags([global(false), forTeam(true)], viewer).example).toBe(true)
  })

  it('a membership row beats the team and global rows', () => {
    expect(resolveFlags([global(true), forTeam(true), forMember(false)], viewer).example).toBe(
      false,
    )
    expect(resolveFlags([forMember(true), forTeam(false), global(false)], viewer).example).toBe(
      true,
    )
  })

  it('ignores rows for another team or membership', () => {
    expect(resolveFlags([forTeam(true, 't2'), forMember(true, 'm2')], viewer).example).toBe(false)
  })

  it('a null viewer reads only the global row', () => {
    expect(resolveFlags([forTeam(true), forMember(true)], null).example).toBe(false)
    expect(resolveFlags([global(true), forTeam(false), forMember(false)], null).example).toBe(true)
  })

  it('ignores rows for keys that are not declared', () => {
    const stale = { ...global(true), key: 'retired' }
    expect(resolveFlags([stale], viewer)).toEqual({
      example: false,
      multiTeam: false,
      matchDetails: false,
    })
  })
})

import { describe, expect, it } from 'vitest'
import type { JoinResponse } from '../../../shared/contracts/access'
import { FLAG_KEYS } from '../../../shared/flags'
import { buildBootstrap, buildFlags } from '../../builders/bootstrap'
import { buildListedMatch, buildMatch, buildMatchList } from '../../builders/matches'
import {
  buildMatchupRow,
  buildMatchups,
  buildPlayerRow,
  buildPlayers,
  buildSummary,
} from '../../builders/reports'
import { buildSeason, buildSeasonList } from '../../builders/seasons'
import { buildJoin, buildTeam, buildTeams } from '../../builders/teams'

const builders: [string, (over?: object) => unknown][] = [
  ['match', buildMatch],
  ['listed match', buildListedMatch],
  ['match list', buildMatchList],
  ['summary', buildSummary],
  ['matchup row', buildMatchupRow],
  ['matchups', buildMatchups],
  ['player row', buildPlayerRow],
  ['players', buildPlayers],
  ['season', buildSeason],
  ['season list', buildSeasonList],
  ['team', buildTeam],
  ['teams', buildTeams],
  ['flags', buildFlags],
  ['bootstrap', buildBootstrap],
]

describe('response builders', () => {
  it.each(builders)('%s: a valid default, and an unknown field fails by name', (_, build) => {
    expect(() => build()).not.toThrow()
    expect(() => build({ surprise: 1 })).toThrow(/surprise/)
  })

  it('names a missing field', () => {
    expect(() => buildMatch({ outcome: undefined as never })).toThrow(/outcome/)
    expect(() => buildBootstrap({ team: undefined as never })).toThrow(/team/)
  })

  it('counts a record as the server does', () => {
    expect(buildSummary()).toMatchObject({ total: 0, winRate: null, excludedTeammateGames: 0 })
    expect(buildSummary({ wins: 6, losses: 3, draws: 1 })).toMatchObject({
      total: 10,
      decisive: 9,
      winRate: 6 / 9,
    })
  })

  it('answers every declared flag, off unless turned on', () => {
    expect(Object.keys(buildFlags())).toEqual(FLAG_KEYS)
    expect(Object.values(buildFlags())).not.toContain(true)
    expect(buildTeams({ flags: { example: true } }).flags.example).toBe(true)
    expect(buildBootstrap({ flags: { example: true } }).flags.example).toBe(true)
  })

  it('derives the capabilities from the role', () => {
    const can = (role: 'member' | 'team_sharer' | 'admin') =>
      buildBootstrap({ viewer: { role } }).capabilities
    expect(can('member')).toMatchObject({
      canInvite: false,
      canManageMembers: false,
      canManageArchetypes: false,
      canManageSeasons: false,
    })
    expect(can('team_sharer')).toMatchObject({
      canInvite: true,
      canManageMembers: false,
      canManageArchetypes: false,
      canManageSeasons: false,
    })
    expect(can('admin')).toMatchObject({
      canInvite: true,
      canManageMembers: true,
      canManageArchetypes: true,
      canManageSeasons: true,
    })
  })

  it.each<[JoinResponse['outcome'], string[]]>([
    ['joined', ['outcome', 'teamId', 'teamName']],
    ['already_member', ['outcome', 'teamId', 'teamName']],
    ['access_removed', ['outcome', 'teamName']],
    ['expired', ['outcome']],
  ])('join: %s carries only its own fields', (outcome, fields) => {
    expect(Object.keys(buildJoin(outcome))).toEqual(fields)
  })
})

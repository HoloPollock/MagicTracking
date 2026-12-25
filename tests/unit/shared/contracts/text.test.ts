import { describe, expect, it } from 'vitest'
import { joinRequestSchema } from '../../../../shared/contracts/access'
import {
  createArchetypeRequestSchema,
  renameArchetypeRequestSchema,
} from '../../../../shared/contracts/archetypes'
import { updateNameRequestSchema } from '../../../../shared/contracts/bootstrap'
import { createDeckRequestSchema, patchDeckRequestSchema } from '../../../../shared/contracts/decks'
import {
  createMatchRequestSchema,
  editMatchRequestSchema,
} from '../../../../shared/contracts/matches'
import {
  createSeasonRequestSchema,
  editSeasonRequestSchema,
  timeZoneSettingSchema,
} from '../../../../shared/contracts/seasons'
import { createTeamRequestSchema } from '../../../../shared/contracts/teams'

const match = { opponent: { kind: 'unknown' }, result: { mode: 'match_only', outcome: 'W' } }
const newMatch = { ...match, deckId: 'd1', idempotencyKey: '3b241101-e2bb-4255-8caf-4136c566a962' }

// Postgres text can't hold a NUL character, so an accepted one would be a 500 (#674).
describe('free text in a request body', () => {
  it.each([
    ['POST /join', joinRequestSchema, 'displayName', {}],
    ['PATCH /me/name', updateNameRequestSchema, 'displayName', {}],
    ['POST /teams, team name', createTeamRequestSchema, 'name', { displayName: 'Me' }],
    ['POST /teams, own name', createTeamRequestSchema, 'displayName', { name: 'Team' }],
    ['POST /archetypes', createArchetypeRequestSchema, 'displayName', { format: 'modern' }],
    ['PATCH /archetypes/:id', renameArchetypeRequestSchema, 'displayName', {}],
    ['POST /decks', createDeckRequestSchema, 'name', { format: 'modern', archetypeId: 'a1' }],
    ['PATCH /decks/:id', patchDeckRequestSchema, 'name', { archetypeId: 'a1', version: 1 }],
    ['POST /matches', createMatchRequestSchema, 'note', newMatch],
    ['PATCH /matches/:id', editMatchRequestSchema, 'note', { ...match, version: 1 }],
    [
      'POST /seasons',
      createSeasonRequestSchema,
      'name',
      { format: 'modern', startsOn: '2027-03-01' },
    ],
    [
      'PATCH /seasons/:id',
      editSeasonRequestSchema,
      'name',
      { startsOn: '2027-03-01', endsOn: null, version: 0 },
    ],
    ['PUT /time-zone', timeZoneSettingSchema, 'timeZone', {}],
  ])('%s refuses a NUL character on its own field', (_, schema, field, rest) => {
    expect(schema.safeParse({ ...rest, [field]: 'a b' }).success).toBe(true)
    for (const text of ['a\0b', '\0']) {
      const refused = schema.safeParse({ ...rest, [field]: text })
      expect(refused.error?.issues.map((i) => i.path)).toEqual([[field]])
    }
  })
})

import { describe, expect, it } from 'vitest'
import {
  ARCHETYPE_MERGE_FORMAT_MISMATCH,
  ARCHETYPE_MERGE_SELF,
  ARCHETYPE_MERGE_TARGET_ALIAS,
  ARCHETYPE_NAME_MAX,
  ARCHETYPE_NAME_TAKEN,
  adminArchetypeCatalogResponseSchema,
  listArchetypesQuerySchema,
  mergeArchetypeRequestSchema,
  mergeArchetypeResponseSchema,
  renameArchetypeRequestSchema,
  renameArchetypeResponseSchema,
} from '../../../../shared/contracts/archetypes'
import { ERROR_STATUS, errorBodySchema } from '../../../../shared/contracts/errors'

const ok = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: unknown) =>
  expect(schema.safeParse(value).success).toBe(true)
const bad = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: unknown) =>
  expect(schema.safeParse(value).success).toBe(false)

const uuid = '7d1f5a3e-2c4b-4e8a-9f10-3b5c6d7e8f90'
const archetype = { id: 'a1', format: 'modern', displayName: 'Burn', canonicalId: 'a1' } as const
const entry = {
  id: 'a1',
  format: 'modern',
  displayName: 'Burn',
  deckCount: 2,
  matchCount: 14,
  aliases: [{ id: 'a2', displayName: 'Boros Burn' }],
} as const

describe('admin archetype catalog (#205)', () => {
  it('is an admin view of GET /archetypes, not a new path', () => {
    ok(listArchetypesQuerySchema, { format: 'modern', view: 'admin' })
    ok(listArchetypesQuerySchema, { format: 'modern' })
    bad(listArchetypesQuerySchema, { format: 'modern', view: 'all' })
  })

  it('has counts and aliases per canonical archetype', () => {
    ok(adminArchetypeCatalogResponseSchema, { archetypes: [entry, { ...entry, aliases: [] }] })
    ok(adminArchetypeCatalogResponseSchema, { archetypes: [{ ...entry, deckCount: 0 }] })
    bad(adminArchetypeCatalogResponseSchema, { archetypes: [{ ...entry, matchCount: -1 }] })
    bad(adminArchetypeCatalogResponseSchema, { archetypes: [{ ...entry, deckCount: 1.5 }] })
    bad(adminArchetypeCatalogResponseSchema, { archetypes: [{ ...entry, aliases: undefined }] })
    bad(adminArchetypeCatalogResponseSchema, { archetypes: [{ ...entry, teamId: 't1' }] })
    bad(adminArchetypeCatalogResponseSchema, {
      archetypes: [{ ...entry, aliases: [{ id: 'a2', displayName: 'x', format: 'modern' }] }],
    })
  })
})

describe('archetype rename (#205)', () => {
  it('reuses the create name rules', () => {
    ok(renameArchetypeRequestSchema, { displayName: 'Boros Burn' })
    ok(renameArchetypeRequestSchema, { displayName: 'a'.repeat(ARCHETYPE_NAME_MAX) })
    expect(renameArchetypeRequestSchema.parse({ displayName: '  Burn  ' }).displayName).toBe('Burn')
    for (const displayName of ['', '   ', 'a'.repeat(ARCHETYPE_NAME_MAX + 1), undefined])
      bad(renameArchetypeRequestSchema, { displayName })
    bad(renameArchetypeRequestSchema, { displayName: 'Burn', format: 'pioneer' })
    bad(renameArchetypeRequestSchema, { displayName: 'Burn', canonicalId: 'a2' })
  })

  it('returns the updated row', () => {
    ok(renameArchetypeResponseSchema, { archetype })
    bad(renameArchetypeResponseSchema, { archetype, created: false })
    bad(renameArchetypeResponseSchema, {})
  })
})

describe('archetype merge (#205)', () => {
  it('takes a UUID target and nothing else', () => {
    ok(mergeArchetypeRequestSchema, { targetId: uuid })
    for (const targetId of ['a1', '', 'not-a-uuid', 42, undefined])
      bad(mergeArchetypeRequestSchema, { targetId })
    bad(mergeArchetypeRequestSchema, { targetId: uuid, format: 'modern' })
  })

  it('returns the target and every row it now maps', () => {
    const merged = [{ ...archetype, id: 'a2', canonicalId: 'a1' }]
    ok(mergeArchetypeResponseSchema, { target: archetype, merged })
    bad(mergeArchetypeResponseSchema, { target: archetype, merged: [] })
    bad(mergeArchetypeResponseSchema, { target: archetype })
    bad(mergeArchetypeResponseSchema, { target: archetype, merged, teamId: 't1' })
  })
})

describe('archetype admin field errors (#205)', () => {
  const codes = [
    ['displayName', ARCHETYPE_NAME_TAKEN],
    ['targetId', ARCHETYPE_MERGE_FORMAT_MISMATCH],
    ['targetId', ARCHETYPE_MERGE_SELF],
    ['targetId', ARCHETYPE_MERGE_TARGET_ALIAS],
  ] as const

  it('are distinct, stable snake_case codes', () => {
    expect(codes.map(([, code]) => code)).toEqual([
      'archetype_name_taken',
      'archetype_merge_format_mismatch',
      'archetype_merge_self',
      'archetype_merge_target_alias',
    ])
  })

  it('travel as 422 validation_failed field errors', () => {
    expect(ERROR_STATUS.validation_failed).toBe(422)
    for (const [field, code] of codes)
      ok(errorBodySchema, {
        error: {
          code: 'validation_failed',
          message: 'Check the highlighted fields.',
          requestId: 'r1',
          fieldErrors: { [field]: [{ code, message: 'x' }] },
        },
      })
  })
})

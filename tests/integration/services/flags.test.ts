import { randomUUID } from 'node:crypto'
import { eq, inArray, or, sql } from 'drizzle-orm'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FlagRefused, parseFlagArgs, pruneFlags, setFlag } from '../../../server/cli/set-flag'
import { featureFlag } from '../../../server/db/schema/flags'
import { membership, team } from '../../../server/db/schema/team'
import { readBootstrap } from '../../../server/services/bootstrap'
import { readFlags, requireFlag } from '../../../server/services/flags'
import { AppError } from '../../../server/utils/errors'
import { databaseUrl } from '../db/test-database'

const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 })
const db = drizzle(pool)
const teamA = randomUUID()
const teamB = randomUUID()
const me = { teamId: teamA, membershipId: randomUUID() }
const mate = { teamId: teamA, membershipId: randomUUID() }
const other = { teamId: teamB, membershipId: randomUUID() }
const viewer = { ...me, displayName: 'Flag Viewer', role: 'member' as const }

/** Rows for this file's teams and memberships only; other files share the database. */
const ownRows = () =>
  db
    .select()
    .from(featureFlag)
    .where(
      or(
        inArray(featureFlag.teamId, [teamA, teamB]),
        inArray(featureFlag.membershipId, [me.membershipId, mate.membershipId, other.membershipId]),
      ),
    )

/**
 * Global rows would leak into every other test file's bootstrap, so global cases run in a
 * transaction that is rolled back.
 */
async function isolated(fn: (tx: NodePgDatabase) => Promise<void>) {
  const rollback = new Error('rollback')
  await db
    .transaction(async (tx) => {
      await fn(tx as unknown as NodePgDatabase)
      throw rollback
    })
    .catch((e: unknown) => {
      if (e !== rollback) throw e
    })
}

beforeAll(async () => {
  await db.insert(team).values([
    { id: teamA, name: 'Flags A' },
    { id: teamB, name: 'Flags B' },
  ])
  await db.insert(membership).values([
    { id: me.membershipId, teamId: teamA, displayName: 'Flag Viewer' },
    { id: mate.membershipId, teamId: teamA, displayName: 'Flag Mate' },
    { id: other.membershipId, teamId: teamB, displayName: 'Flag Other' },
  ])
})

afterAll(async () => {
  // The cascade test may already have deleted team A.
  await db.delete(membership).where(inArray(membership.teamId, [teamA, teamB]))
  await db.delete(team).where(inArray(team.id, [teamA, teamB]))
  await pool.end()
})

describe('readFlags and bootstrap', () => {
  it('every declared flag is off with no rows, in bootstrap too', async () => {
    expect(await readFlags(db, me)).toEqual({
      example: false,
      multiTeam: false,
      matchDetails: false,
    })
    expect((await readBootstrap(db, viewer)).flags).toEqual({
      example: false,
      multiTeam: false,
      matchDetails: false,
    })
  })

  it('a team row turns it on for the team only; a membership row overrides it', async () => {
    await isolated(async (tx) => {
      await setFlag(tx, 'example', true, { scope: 'team', id: teamA })
      expect(await readFlags(tx, me)).toEqual({
        example: true,
        multiTeam: false,
        matchDetails: false,
      })
      expect(await readFlags(tx, mate)).toEqual({
        example: true,
        multiTeam: false,
        matchDetails: false,
      })
      expect(await readFlags(tx, other)).toEqual({
        example: false,
        multiTeam: false,
        matchDetails: false,
      })

      await setFlag(tx, 'example', false, { scope: 'membership', id: me.membershipId })
      expect((await readBootstrap(tx, viewer)).flags).toEqual({
        example: false,
        multiTeam: false,
        matchDetails: false,
      })
      expect(await readFlags(tx, mate)).toEqual({
        example: true,
        multiTeam: false,
        matchDetails: false,
      })
    })
  })

  it('a global row applies to every team unless a narrower row says otherwise', async () => {
    await isolated(async (tx) => {
      await setFlag(tx, 'example', true, { scope: 'global' })
      await setFlag(tx, 'example', false, { scope: 'team', id: teamB })
      expect(await readFlags(tx, me)).toEqual({
        example: true,
        multiTeam: false,
        matchDetails: false,
      })
      expect(await readFlags(tx, other)).toEqual({
        example: false,
        multiTeam: false,
        matchDetails: false,
      })
    })
    expect(await readFlags(db, me)).toEqual({
      example: false,
      multiTeam: false,
      matchDetails: false,
    })
  })

  it('requireFlag throws the unknown-route 404 when off and passes when on', async () => {
    const err = await requireFlag(db, me, 'example').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AppError)
    expect(err).toMatchObject({ code: 'not_found', message: 'No such API route', status: 404 })
    await isolated(async (tx) => {
      await setFlag(tx, 'example', true, { scope: 'membership', id: me.membershipId })
      await expect(requireFlag(tx, me, 'example')).resolves.toBeUndefined()
    })
  })

  // A failed read must fail the request, never resolve with a flag value (#283 item 3).
  it('a failed flag query rejects bootstrap and requireFlag instead of turning a flag on', async () => {
    const breakFlagTable = (tx: NodePgDatabase) =>
      tx.execute(sql`ALTER TABLE feature_flag RENAME TO feature_flag_broken`)
    await isolated(async (tx) => {
      await setFlag(tx, 'example', true, { scope: 'membership', id: me.membershipId })
      await breakFlagTable(tx)
      await expect(readBootstrap(tx, viewer)).rejects.toThrow(/"feature_flag"/)
    })
    await isolated(async (tx) => {
      await setFlag(tx, 'example', true, { scope: 'membership', id: me.membershipId })
      await breakFlagTable(tx)
      await expect(requireFlag(tx, me, 'example')).rejects.toThrow(/"feature_flag"/)
    })
  })
})

describe('set-flag CLI', () => {
  it('parses on/off, a target, and --prune; anything else is usage', () => {
    expect(parseFlagArgs(['example', 'on'])).toEqual({
      action: 'set',
      key: 'example',
      enabled: true,
      target: { scope: 'global' },
    })
    expect(parseFlagArgs(['example', 'off', '--team', teamA])).toMatchObject({
      enabled: false,
      target: { scope: 'team', id: teamA },
    })
    expect(parseFlagArgs(['example', 'on', '--membership', me.membershipId])).toMatchObject({
      target: { scope: 'membership', id: me.membershipId },
    })
    expect(parseFlagArgs(['--prune'])).toEqual({ action: 'prune' })
    for (const bad of [
      [],
      ['example'],
      ['example', 'yes'],
      ['example', 'on', '--team'],
      ['example', 'on', '--x', teamA],
      ['example', 'on', '--team', teamA, 'extra'],
    ]) {
      expect(parseFlagArgs(bad)).toBeNull()
    }
  })

  it('is idempotent: setting the same value twice leaves one row', async () => {
    await setFlag(db, 'example', true, { scope: 'team', id: teamB })
    await setFlag(db, 'example', true, { scope: 'team', id: teamB })
    await setFlag(db, 'example', false, { scope: 'team', id: teamB })
    await setFlag(db, 'example', false, { scope: 'team', id: teamB })
    const rows = (await ownRows()).filter((r) => r.teamId === teamB)
    expect(rows).toMatchObject([
      { key: 'example', scope: 'team', enabled: false, membershipId: null },
    ])
    await isolated(async (tx) => {
      await setFlag(tx, 'example', true, { scope: 'global' })
      await setFlag(tx, 'example', true, { scope: 'global' })
      const global = await tx.select().from(featureFlag).where(eq(featureFlag.scope, 'global'))
      expect(global).toHaveLength(1)
    })
  })

  it('rejects unknown keys, bad ids, and missing targets without writing', async () => {
    const before = (await ownRows()).length
    await expect(setFlag(db, 'nope', true, { scope: 'team', id: teamA })).rejects.toBeInstanceOf(
      FlagRefused,
    )
    await expect(setFlag(db, 'example', true, { scope: 'team', id: 'x' })).rejects.toBeInstanceOf(
      FlagRefused,
    )
    await expect(
      setFlag(db, 'example', true, { scope: 'membership', id: randomUUID() }),
    ).rejects.toThrow(/^No membership /)
    expect((await ownRows()).length).toBe(before)
  })

  it('--prune deletes rows for undeclared keys only', async () => {
    await isolated(async (tx) => {
      await tx
        .insert(featureFlag)
        .values({ key: 'retired', scope: 'team', teamId: teamA, enabled: true })
      await setFlag(tx, 'example', true, { scope: 'team', id: teamA })
      expect(await pruneFlags(tx)).toBe(1)
      const left = await tx
        .select({ key: featureFlag.key })
        .from(featureFlag)
        .where(eq(featureFlag.teamId, teamA))
      expect(left).toEqual([{ key: 'example' }])
    })
  })
})

describe('feature_flag table', () => {
  it('requires exactly the target column that matches the scope', async () => {
    const bad = [
      { key: 'example', scope: 'global', teamId: teamA, enabled: true },
      { key: 'example', scope: 'team', enabled: true },
      {
        key: 'example',
        scope: 'team',
        teamId: teamA,
        membershipId: me.membershipId,
        enabled: true,
      },
      { key: 'example', scope: 'membership', teamId: teamA, enabled: true },
      { key: 'example', scope: 'everyone', enabled: true },
    ]
    for (const values of bad) {
      await expect(db.insert(featureFlag).values(values)).rejects.toMatchObject({
        cause: { code: '23514' },
      })
    }
  })

  it('deleting a membership or a team deletes its flag rows', async () => {
    await setFlag(db, 'example', true, { scope: 'membership', id: mate.membershipId })
    await setFlag(db, 'example', true, { scope: 'team', id: teamA })
    await db.delete(membership).where(eq(membership.id, mate.membershipId))
    expect((await ownRows()).filter((r) => r.membershipId === mate.membershipId)).toEqual([])
    await db.delete(membership).where(eq(membership.teamId, teamA))
    await db.delete(team).where(eq(team.id, teamA))
    expect((await ownRows()).filter((r) => r.teamId === teamA)).toEqual([])
  })
})

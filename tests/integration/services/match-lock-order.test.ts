import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { OPPONENT_MEMBER_INVALID } from '../../../shared/domain/teammate-opponent'
import { eraseMember } from '../../../server/cli/erase-member'
import { user } from '../../../server/db/schema/auth'
import { archetype, deck, memberPreference } from '../../../server/db/schema/catalog'
import { game, idempotencyRecord, match } from '../../../server/db/schema/matches'
import { membership, team } from '../../../server/db/schema/team'
import type { ResolvedMembership } from '../../../server/policies/membership'
import {
  createArchetype,
  mergeArchetype,
  renameArchetype,
} from '../../../server/services/archetypes'
import { createDeck, deleteDeck, patchDeck, setLastDeck } from '../../../server/services/decks'
import { createMatch, deleteMatch, editMatch } from '../../../server/services/matches'
import { updateMember } from '../../../server/services/members'
import { leaveTeam } from '../../../server/services/teams'
import { AppError } from '../../../server/utils/errors'
import { lockWaits, queued as queuedBehind, waitForLocks } from '../db/lock-waits'
import { databaseUrl } from '../db/test-database'

const pool = new pg.Pool({ connectionString: databaseUrl, max: 5 })
const db = drizzle(pool)
const teamId = randomUUID()
// Rows are locked in id order, so which id is lower decides who deadlocks: the reporter's
// membership is below the teammate's, and the opponent's archetype is below the reporter's own.
const low = '00000000-0000-4000-8000-000000000000'
const high = 'ffffffff-ffff-4fff-bfff-ffffffffffff'
const [reporter, mate, opponentArchetype, ownArchetype] = [low, high, low, high]
const [reporterDeck, mateDeck] = [randomUUID(), randomUUID()]

const viewer = (membershipId: string, role: ResolvedMembership['role']): ResolvedMembership => ({
  membershipId,
  teamId,
  role,
  displayName: membershipId,
})
const admin = viewer(reporter, 'admin')
const opponent = { kind: 'known', archetypeId: opponentArchetype } as const
const result = { mode: 'match_only', outcome: 'W' } as const

let logged: string
const log = (on: NodePgDatabase = db) =>
  createMatch(on, { id: 'reporter' }, teamId, {
    deckId: reporterDeck,
    opponent,
    result,
    opponentMember: mate,
    idempotencyKey: randomUUID(),
  })
const edit = () =>
  editMatch(db, admin, logged, { version: 1, opponent, result, opponentMember: mate })
const leave = () => leaveTeam(db, viewer(mate, 'member'))

const outcome = (p: Promise<unknown>) =>
  p.then(
    () => 'saved',
    (e: unknown) => {
      if (!(e instanceof AppError)) throw e
      return Object.values(e.fieldErrors ?? {})[0]?.[0]?.code ?? e.code
    },
  )

const queued = (
  table: typeof membership | typeof archetype,
  id: string,
  first: () => Promise<unknown>,
  second: () => Promise<unknown>,
) =>
  queuedBehind(
    db,
    table,
    id,
    () => outcome(first()),
    () => outcome(second()),
  )

beforeEach(async () => {
  for (const table of [
    game,
    idempotencyRecord,
    match,
    memberPreference,
    deck,
    archetype,
    membership,
    team,
    user,
  ])
    await db.delete(table)
  await db
    .insert(user)
    .values(['reporter', 'mate'].map((id) => ({ id, name: id, email: `${id}@users.invalid` })))
  await db.insert(team).values({ id: teamId, name: 'Lock order' })
  await db.insert(membership).values([
    { id: reporter, teamId, userId: 'reporter', displayName: 'Reporter', role: 'admin' },
    { id: mate, teamId, userId: 'mate', displayName: 'Mate' },
  ])
  await db.insert(archetype).values(
    [ownArchetype, opponentArchetype].map((id) => ({
      id,
      teamId,
      format: 'modern',
      displayName: id,
      normalizedName: id,
      canonicalId: id,
    })),
  )
  await db.insert(deck).values(
    [
      { id: reporterDeck, ownerMembershipId: reporter },
      { id: mateDeck, ownerMembershipId: mate },
    ].map((d) => ({ ...d, teamId, name: 'Deck', format: 'modern', archetypeId: ownArchetype })),
  )
  const saved = await createMatch(db, { id: 'reporter' }, teamId, {
    deckId: reporterDeck,
    opponent: { kind: 'unknown' },
    result,
    idempotencyKey: randomUUID(),
  })
  logged = saved.id
})
afterAll(() => pool.end())

describe.each([
  ['logging a match', () => log()],
  ['editing a match', edit],
])('%s at the same time as', (_, write) => {
  describe.each([
    ['its teammate leaves', leave, OPPONENT_MEMBER_INVALID],
    ['its teammate is erased', () => eraseMember(db, mate), OPPONENT_MEMBER_INVALID],
    [
      'its teammate is removed',
      () => updateMember(db, admin, mate, { status: 'removed' }),
      OPPONENT_MEMBER_INVALID,
    ],
    [
      'its teammate changes role',
      () => updateMember(db, admin, mate, { role: 'team_sharer' }),
      'saved',
    ],
  ])('%s', (_, change, afterChange) => {
    it('match first: both are saved', async () => {
      expect(await queued(membership, mate, write, change)).toEqual(['saved', 'saved'])
    })

    it(`match second: ${afterChange}`, async () => {
      expect(await queued(membership, mate, change, write)).toEqual(['saved', afterChange])
    })
  })

  describe('its archetypes are merged', () => {
    const merge = () => mergeArchetype(db, admin, ownArchetype, { targetId: opponentArchetype })

    it('match first: both are saved', async () => {
      expect(await queued(archetype, opponentArchetype, write, merge)).toEqual(['saved', 'saved'])
    })

    it('match second: both are saved', async () => {
      expect(await queued(archetype, opponentArchetype, merge, write)).toEqual(['saved', 'saved'])
    })
  })
})

describe('a member who loses access to the team', () => {
  const member = viewer(mate, 'member')
  const unusedDeck = randomUUID()
  let own: string
  // Naming the admin, whose membership id is lower, makes the write lock two memberships.
  const logOwn = (opponentMember?: string) =>
    createMatch(db, { id: 'mate' }, teamId, {
      deckId: mateDeck,
      opponent,
      result: { mode: 'games', games: ['W', 'W'] },
      opponentMember,
      idempotencyKey: randomUUID(),
    })
  const editOwn = () =>
    editMatch(db, member, own, { version: 1, opponent, result, opponentMember: reporter })
  const deleteOwn = () => deleteMatch(db, member, own)
  const newDeck = { name: 'New', format: 'modern', archetypeId: ownArchetype } as const
  const addDeck = () => createDeck(db, member, { ...newDeck, idempotencyKey: randomUUID() })
  const renameDeck = () =>
    patchDeck(db, member, unusedDeck, { name: 'New', archetypeId: ownArchetype, version: 1 })
  const removeDeck = () => deleteDeck(db, member, unusedDeck)
  const addArchetype = () => createArchetype(db, member, { format: 'modern', displayName: 'New' })
  const rememberDeck = () => setLastDeck(db, member, mateDeck)
  const matches = () => db.$count(match)
  const decksNamedNew = () => db.$count(deck, eq(deck.name, 'New'))
  const stored = () =>
    Promise.all([
      db.select().from(match).orderBy(match.id),
      db.select().from(game).orderBy(game.matchId, game.ordinal),
      db.select().from(idempotencyRecord).orderBy(idempotencyRecord.key),
      db.select().from(deck).orderBy(deck.id),
      db.select().from(archetype).orderBy(archetype.id),
      db.select().from(memberPreference),
    ])
  const status = async () =>
    (await db.select().from(membership).where(eq(membership.id, mate)))[0]?.status

  beforeEach(async () => {
    own = (await logOwn()).id
    await db
      .insert(deck)
      .values({ ...newDeck, id: unusedDeck, teamId, ownerMembershipId: mate, name: 'Unused' })
  })

  describe.each([
    ['logging a match', () => logOwn(), matches, 3],
    ['logging a match against a teammate', () => logOwn(reporter), matches, 3],
    ['editing their match', editOwn, matches, 2],
    ['deleting their match', deleteOwn, matches, 1],
    ['adding a deck', addDeck, decksNamedNew, 1],
    ['editing their deck', renameDeck, decksNamedNew, 1],
    ['deleting their deck', removeDeck, () => db.$count(deck, eq(deck.id, unusedDeck)), 0],
    ['adding an archetype', addArchetype, () => db.$count(archetype), 3],
    ['remembering their last deck', rememberDeck, () => db.$count(memberPreference), 1],
  ])('%s', (_, write, count, countAfter) => {
    it.each([
      ['leave', leave, countAfter],
      ['are removed', () => updateMember(db, admin, mate, { status: 'removed' }), countAfter],
      // Erasure deletes the remembered deck, even one saved just before it.
      ['are erased', () => eraseMember(db, mate), write === rememberDeck ? 0 : countAfter],
    ])('just before they %s: both are saved', async (_, lose, expected) => {
      expect(await queued(membership, mate, write, lose)).toEqual(['saved', 'saved'])
      expect(await count()).toBe(expected)
      expect(await status()).toBe('removed')
    })

    it.each([
      ['left', leave],
      ['were removed', () => updateMember(db, admin, mate, { status: 'removed' })],
      ['were erased', () => eraseMember(db, mate)],
    ])('just after they %s: refused, and nothing is written', async (_, lose) => {
      const before = await stored()
      expect(await queued(membership, mate, lose, write)).toEqual(['saved', 'access_removed'])
      expect(await stored()).toEqual(before)
    })
  })

  it.each([
    ['editing their match', editOwn],
    ['deleting their match', deleteOwn],
    ['adding a deck', addDeck],
    ['editing their deck', renameDeck],
    ['deleting their deck', removeDeck],
    ['adding an archetype', addArchetype],
    ['remembering their last deck', rememberDeck],
  ])('%s: refused when access was lost after the request resolved it', async (_, write) => {
    await leave()
    const before = await stored()
    expect(await outcome(write())).toBe('access_removed')
    expect(await stored()).toEqual(before)
  })

  it.each([
    [
      'deck',
      (idempotencyKey: string, name: string) =>
        createDeck(db, member, { ...newDeck, name, idempotencyKey }),
    ],
    [
      'match',
      (idempotencyKey: string, note: string) =>
        createMatch(db, { id: 'mate' }, teamId, {
          deckId: mateDeck,
          opponent,
          result,
          note,
          idempotencyKey,
        }),
    ],
  ])('resending a saved %s after they left: refused, unchanged or changed', async (_, send) => {
    const key = randomUUID()
    await send(key, 'Original')
    expect(await outcome(send(key, 'Original'))).toBe('saved')
    expect(await outcome(send(key, 'Changed'))).toBe('idempotency_conflict')
    await leave()
    const before = await stored()
    expect({
      unchanged: await outcome(send(key, 'Original')),
      changed: await outcome(send(key, 'Changed')),
    }).toEqual({ unchanged: 'access_removed', changed: 'access_removed' })
    expect(await stored()).toEqual(before)
  })
})

it('two teammates logging against each other do not wait for each other', async () => {
  await db.transaction(async (tx) => {
    await log(tx)
    const other = createMatch(db, { id: 'mate' }, teamId, {
      deckId: mateDeck,
      opponent,
      result,
      opponentMember: reporter,
      idempotencyKey: randomUUID(),
    })
    expect(await outcome(other)).toBe('saved')
  })
})

it.each([
  ['merge', () => mergeArchetype(db, admin, ownArchetype, { targetId: opponentArchetype })],
  ['rename', () => renameArchetype(db, admin, opponentArchetype, { displayName: 'Burn' })],
])('logging a match does not wait for a %s in progress', async (_, change) => {
  let changed: Promise<string> | undefined
  await db.transaction(async (tx) => {
    await tx.select().from(archetype).where(eq(archetype.id, opponentArchetype)).for('update')
    changed = outcome(change())
    await waitForLocks(db, 1)
    const logging = createMatch(db, { id: 'mate' }, teamId, {
      deckId: mateDeck,
      opponent: { kind: 'unknown' },
      result,
      idempotencyKey: randomUUID(),
    })
    expect(await outcome(logging)).toBe('saved')
  })
  expect(await changed).toBe('saved')
})

it('logging a match does not wait for a change to another member in progress', async () => {
  const other = randomUUID()
  await db.insert(membership).values({ id: other, teamId, displayName: 'Other' })
  await db.transaction(async (tx) => {
    await updateMember(tx, admin, other, { role: 'team_sharer' })
    const logging = db.transaction(async (own) => {
      await own.execute(sql`SET LOCAL lock_timeout = '1s'`)
      return createMatch(own, { id: 'mate' }, teamId, {
        deckId: mateDeck,
        opponent: { kind: 'unknown' },
        result,
        idempotencyKey: randomUUID(),
      })
    })
    expect(await outcome(logging)).toBe('saved')
  })
})

it('renaming an archetype while someone adds that name and someone else leaves: all finish', async () => {
  let results: Promise<string[]> | undefined
  await db.transaction(async (tx) => {
    await tx.select().from(archetype).where(eq(archetype.id, ownArchetype)).for('update')
    const renamed = outcome(renameArchetype(db, admin, ownArchetype, { displayName: 'Burn' }))
    await waitForLocks(db, 1)
    const left = outcome(leave())
    await waitForLocks(db, 2)
    let done = false
    const added = outcome(createArchetype(db, admin, { format: 'modern', displayName: 'Burn' }))
    void added.finally(() => (done = true))
    results = Promise.all([renamed, left, added])
    await expect.poll(async () => done || (await lockWaits(db)) === 3).toBe(true)
  })
  expect(await results).toEqual(['archetype_name_taken', 'saved', 'saved'])
})

it('renaming an archetype while someone adds that name and two others leave: all finish', async () => {
  let results: Promise<string[]> | undefined
  // Stands in for the first of the two leaving.
  await db.transaction(async (tx) => {
    await tx.select().from(team).where(eq(team.id, teamId)).for('update')
    const renamed = outcome(renameArchetype(db, admin, ownArchetype, { displayName: 'Burn' }))
    await waitForLocks(db, 1)
    const left = outcome(leave())
    await waitForLocks(db, 2)
    const added = outcome(createArchetype(db, admin, { format: 'modern', displayName: 'Burn' }))
    results = Promise.all([renamed, left, added])
    await waitForLocks(db, 3)
  })
  expect(await results).toEqual(['saved', 'saved', 'saved'])
})

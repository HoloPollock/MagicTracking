import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  DECK_FORMAT_LOCKED,
  deckSchema,
  listDecksResponseSchema,
} from '../../../shared/contracts/decks'
import type { FieldErrors } from '../../../shared/contracts/errors'
import { user } from '../../../server/db/schema/auth'
import { archetype, deck, memberPreference } from '../../../server/db/schema/catalog'
import { game, idempotencyRecord, match } from '../../../server/db/schema/matches'
import { membership, team } from '../../../server/db/schema/team'
import type { ResolvedMembership } from '../../../server/policies/membership'
import {
  createDeck,
  deleteDeck,
  listDecks,
  patchDeck,
  setLastDeck,
} from '../../../server/services/decks'
import { createMatch } from '../../../server/services/matches'
import { AppError } from '../../../server/utils/errors'
import { hashRequest } from '../../../server/services/idempotency'
import { failAtCommit } from '../db/fail-at-commit'
import { databaseUrl } from '../db/test-database'

// The timeout turns a query that waits for a connection its own transaction holds into an error.
const pool = new pg.Pool({ connectionString: databaseUrl, max: 4, connectionTimeoutMillis: 4000 })
const db = drizzle(pool)
const run = Math.random().toString(36).slice(2, 8)
const id = () => randomUUID()
const teams = { a: id(), b: id() }
const m = { me: id(), admin: id(), gone: id(), other: id() }
const a = { burn: id(), murktide: id(), rakdos: id(), otherBurn: id() }
const d = { used: id(), mate: id(), goneDeck: id(), archived: id(), other: id() }

const viewer = (
  membershipId: string,
  role: ResolvedMembership['role'] = 'member',
  teamId = teams.a,
) => ({
  membershipId,
  teamId,
  role,
  displayName: 'Viewer',
})
const me = viewer(m.me)
type Failure = { code: string; fieldErrors?: FieldErrors | undefined }
/** The thrown error, to check its message as well as its code. */
const caught = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => e as AppError | null,
  )
const fail = (p: Promise<unknown>): Promise<Failure> =>
  p.then(
    () => ({ code: 'resolved' }),
    (e: unknown) =>
      e instanceof AppError ? { code: e.code, fieldErrors: e.fieldErrors } : { code: String(e) },
  )
const firstFieldCode = (f: Failure) => Object.values(f.fieldErrors ?? {})[0]?.[0]?.code

beforeAll(async () => {
  const users = ['me', 'admin', 'gone', 'other'].map((k) => `dk-${k}-${run}`)
  await db
    .insert(user)
    .values(users.map((uid) => ({ id: uid, name: 'Player', email: `google-${uid}@users.invalid` })))
  await db.insert(team).values([
    { id: teams.a, name: `Decks A ${run}` },
    { id: teams.b, name: `Decks B ${run}` },
  ])
  await db.insert(membership).values([
    { id: m.me, teamId: teams.a, userId: users[0]!, displayName: 'Test Me' },
    { id: m.admin, teamId: teams.a, userId: users[1]!, displayName: 'Test Admin', role: 'admin' },
    {
      id: m.gone,
      teamId: teams.a,
      userId: users[2]!,
      displayName: 'Test Gone',
      status: 'removed',
      removedAt: new Date(),
    },
    { id: m.other, teamId: teams.b, userId: users[3]!, displayName: 'Test Other' },
  ])
  const arch = (aid: string, teamId: string, format: string, name: string) => ({
    id: aid,
    teamId,
    format,
    displayName: name,
    normalizedName: name.toLowerCase(),
    canonicalId: aid,
  })
  await db
    .insert(archetype)
    .values([
      arch(a.burn, teams.a, 'modern', 'Burn'),
      arch(a.murktide, teams.a, 'modern', 'Murktide'),
      arch(a.rakdos, teams.a, 'pioneer', 'Rakdos'),
      arch(a.otherBurn, teams.b, 'modern', 'Burn'),
    ])
  const dk = (
    did: string,
    teamId: string,
    owner: string,
    name: string,
    archetypeId: string,
    extra = {},
  ) => ({
    id: did,
    teamId,
    ownerMembershipId: owner,
    name,
    format: 'modern',
    archetypeId,
    ...extra,
  })
  await db.insert(deck).values([
    dk(d.used, teams.a, m.me, 'A Used Burn', a.burn),
    dk(d.mate, teams.a, m.admin, 'B Admin Burn', a.burn),
    dk(d.goneDeck, teams.a, m.gone, 'C Gone Burn', a.burn),
    dk(d.archived, teams.a, m.me, 'D Old Murktide', a.murktide, {
      archivedAt: new Date('2026-01-01T00:00:00Z'),
    }),
    dk(d.other, teams.b, m.other, 'Other Burn', a.otherBurn),
  ])
  await db.insert(match).values({
    teamId: teams.a,
    reporterMembershipId: m.me,
    deckId: d.used,
    format: 'modern',
    ownArchetypeId: a.burn,
    opponentStatus: 'unknown',
    entryMode: 'match_only',
    outcome: 'W',
  })
})

afterAll(async () => {
  for (const t of Object.values(teams)) {
    await db.execute(
      sql`DELETE FROM idempotency_record WHERE actor_membership_id IN (SELECT id FROM membership WHERE team_id = ${t})`,
    )
    await db.execute(
      sql`DELETE FROM member_preference WHERE membership_id IN (SELECT id FROM membership WHERE team_id = ${t})`,
    )
    for (const table of ['match', 'deck', 'archetype', 'membership']) {
      await db.execute(sql`DELETE FROM ${sql.raw(table)} WHERE team_id = ${t}`)
    }
    await db.execute(sql`DELETE FROM team WHERE id = ${t}`)
  }
  await db.execute(sql`DELETE FROM "user" WHERE id LIKE ${`dk-%-${run}`}`)
  await pool.end()
})

describe('listDecks', () => {
  it('returns the whole team, archived and former members included, and nothing else', async () => {
    const { decks } = listDecksResponseSchema.parse(await listDecks(db, me))
    expect(decks.map((x) => x.id)).toEqual([d.used, d.mate, d.goneDeck, d.archived])
    expect(decks[0]).toMatchObject({
      hasMatches: true,
      version: 1,
      owner: { membershipId: m.me, formerMember: false },
    })
    expect(decks[1]?.hasMatches).toBe(false)
    expect(decks[2]?.owner).toEqual({
      membershipId: m.gone,
      displayName: 'Test Gone',
      formerMember: true,
    })
    expect(decks[3]?.archivedAt).toBe('2026-01-01T00:00:00.000Z')
  })

  it('counts matches per deck, once per match whatever its games, archived decks included', async () => {
    const logged = (deckId: string, archetypeId: string, entryMode: string) =>
      db
        .insert(match)
        .values({
          teamId: teams.a,
          reporterMembershipId: m.me,
          deckId,
          format: 'modern',
          ownArchetypeId: archetypeId,
          opponentStatus: 'unknown',
          entryMode,
          outcome: 'W',
        })
        .returning({ id: match.id })
    const [multi] = await logged(d.used, a.burn, 'games')
    await db
      .insert(game)
      .values(['W', 'L', 'W'].map((result, i) => ({ matchId: multi!.id, ordinal: i + 1, result })))
    await logged(d.archived, a.murktide, 'match_only')
    const { decks } = listDecksResponseSchema.parse(await listDecks(db, me))
    expect(decks.map((x) => [x.id, x.matchCount, x.hasMatches])).toEqual([
      [d.used, 2, true],
      [d.mate, 0, false],
      [d.goneDeck, 0, false],
      [d.archived, 1, true],
    ])
  })
})

describe('createDeck', () => {
  it('creates a deck owned by the caller in the caller’s team', async () => {
    const created = deckSchema.parse(
      await createDeck(db, me, { name: 'New Burn', format: 'modern', archetypeId: a.burn }),
    )
    expect(created).toMatchObject({
      owner: { membershipId: m.me, displayName: 'Test Me' },
      archetype: { id: a.burn, displayName: 'Burn' },
      archivedAt: null,
      hasMatches: false,
      version: 1,
    })
    const { rows } = await db.execute(sql`SELECT team_id FROM deck WHERE id = ${created.id}`)
    expect(rows[0]).toEqual({ team_id: teams.a })
  })

  it.each([
    ['another format', a.rakdos],
    ['another team', a.otherBurn],
    ['a non-UUID', 'burn'],
  ])('refuses an archetype from %s (422)', async (_, archetypeId) => {
    const f = await fail(createDeck(db, me, { name: 'x', format: 'modern', archetypeId }))
    expect(f.code).toBe('validation_failed')
    expect(firstFieldCode(f)).toBe('archetype_not_in_format')
  })
})

describe('createDeck with an idempotency key (#575)', () => {
  const request = () => ({
    name: `Keyed ${id()}`,
    format: 'modern' as const,
    archetypeId: a.burn,
    idempotencyKey: id(),
  })
  const decksNamed = (name: string) => db.$count(deck, eq(deck.name, name))
  const records = (key: string) =>
    db.select().from(idempotencyRecord).where(eq(idempotencyRecord.key, key))

  it('an identical retry returns the same deck and stores nothing new', async () => {
    const req = request()
    const first = await createDeck(db, me, req)
    expect(await createDeck(db, me, req)).toEqual(first)
    expect(await decksNamed(req.name)).toBe(1)
  })

  it('records only the deck id, never its name', async () => {
    const req = request()
    const { id: deckId } = await createDeck(db, me, req)
    const rows = await records(req.idempotencyKey)
    expect(rows).toHaveLength(1)
    const { idempotencyKey, ...hashed } = req
    expect(rows[0]).toMatchObject({
      actorMembershipId: m.me,
      // Literal: a renamed operation would orphan every stored record.
      operation: 'deck.create',
      key: idempotencyKey,
      requestHash: hashRequest(hashed),
      response: { id: deckId },
    })
    expect(JSON.stringify(rows)).not.toContain(req.name)
  })

  it('six simultaneous requests with one key make one deck, and all get it', async () => {
    const req = request()
    const made = await Promise.all(Array.from({ length: 6 }, () => createDeck(db, me, req)))
    expect(new Set(made.map((x) => x.id)).size).toBe(1)
    expect(await decksNamed(req.name)).toBe(1)
    expect(await records(req.idempotencyKey)).toHaveLength(1)
  })

  it.each([
    ['name', { name: 'Different' }],
    ['format and archetype', { format: 'pioneer' as const, archetypeId: a.rakdos }],
  ])(
    'the same key with a different %s → 409 idempotency_conflict, nothing made',
    async (_, over) => {
      const req = request()
      await createDeck(db, me, req)
      const before = await db.$count(deck, eq(deck.teamId, teams.a))
      expect((await fail(createDeck(db, me, { ...req, ...over }))).code).toBe(
        'idempotency_conflict',
      )
      expect(await db.$count(deck, eq(deck.teamId, teams.a))).toBe(before)
    },
  )

  it('another member, or a match save, can use the same key', async () => {
    const req = request()
    const mine = await createDeck(db, me, req)
    const theirs = await createDeck(db, viewer(m.admin, 'admin'), req)
    expect(theirs.id).not.toBe(mine.id)
    expect(theirs.owner.membershipId).toBe(m.admin)
    const saved = await createMatch(db, { id: `dk-me-${run}` }, teams.a, {
      deckId: mine.id,
      opponent: { kind: 'unknown' },
      result: { mode: 'match_only', outcome: 'W' },
      idempotencyKey: req.idempotencyKey,
    })
    expect(saved.deck.id).toBe(mine.id)
    expect((await createDeck(db, me, req)).id).toBe(mine.id)
  })

  it('a retry after an edit or archive returns the deck as it is now', async () => {
    const req = request()
    const { id: deckId } = await createDeck(db, me, req)
    const edit = { name: 'Renamed', archetypeId: a.murktide, version: 1 }
    const edited = await patchDeck(db, me, deckId, edit)
    expect(await createDeck(db, me, req)).toEqual(edited)
    const archived = await patchDeck(db, me, deckId, { archived: true, version: 2 })
    expect(archived.archivedAt).not.toBeNull()
    expect(await createDeck(db, me, req)).toEqual(archived)
  })

  it('a retry after a delete → 404, and the deck is not made again', async () => {
    const req = request()
    await deleteDeck(db, me, (await createDeck(db, me, req)).id)
    expect((await fail(createDeck(db, me, req))).code).toBe('not_found')
    expect(await decksNamed(req.name)).toBe(0)
  })

  it('a refused create does not use up the key', async () => {
    const req = request()
    const refused = createDeck(db, me, { ...req, archetypeId: a.rakdos })
    expect((await fail(refused)).code).toBe('validation_failed')
    expect(await records(req.idempotencyKey)).toEqual([])
    expect((await createDeck(db, me, req)).name).toBe(req.name)
  })

  it('without a key, the same request twice makes two decks and no record', async () => {
    const { idempotencyKey, ...req } = request()
    await createDeck(db, me, req)
    await createDeck(db, me, req)
    expect(await decksNamed(req.name)).toBe(2)
    expect(await records(idempotencyKey)).toEqual([])
  })

  it.each(['deck', 'idempotency_record'] as const)(
    'a create whose %s row fails at commit leaves neither a deck nor a record',
    async (table) => {
      const req = request()
      const row = {
        deck: `NEW.name = '${req.name}'`,
        idempotency_record: `NEW.key = '${req.idempotencyKey}'`,
      }
      await failAtCommit(db, table, row[table], async () => {
        const error = await caught(createDeck(db, me, req))
        expect(await records(req.idempotencyKey), 'retry record left behind').toEqual([])
        expect(await decksNamed(req.name), 'deck left behind').toBe(0)
        expect(error?.message).toContain('Failed query: commit')
      })
    },
  )
})

describe('patchDeck', () => {
  const fresh = () =>
    createDeck(db, me, { name: 'Patch Me', format: 'modern', archetypeId: a.burn })

  it('edits name and archetype, bumping the version; a stale version → 409 stale_edit', async () => {
    const x = await fresh()
    const edited = await patchDeck(db, me, x.id, {
      name: 'Patched',
      archetypeId: a.murktide,
      version: 1,
    })
    expect(edited).toMatchObject({ name: 'Patched', archetype: { id: a.murktide }, version: 2 })
    expect(
      (await fail(patchDeck(db, me, x.id, { name: 'Again', archetypeId: a.burn, version: 1 })))
        .code,
    ).toBe('stale_edit')
  })

  it('archives and unarchives; archiving twice keeps the first time', async () => {
    const x = await fresh()
    const archived = await patchDeck(db, me, x.id, { archived: true, version: 1 })
    expect(archived.archivedAt).not.toBeNull()
    const again = await patchDeck(db, me, x.id, { archived: true, version: 2 })
    expect(again.archivedAt).toBe(archived.archivedAt)
    expect(await patchDeck(db, me, x.id, { archived: false, version: 3 })).toMatchObject({
      archivedAt: null,
      version: 4,
    })
  })

  it('changes the format of a deck with no matches, checking the archetype against it', async () => {
    const x = await fresh()
    const edit = { name: 'Moved', format: 'pioneer' as const, version: 1 }
    const wrong = await fail(patchDeck(db, me, x.id, { ...edit, archetypeId: a.burn }))
    expect(firstFieldCode(wrong)).toBe('archetype_not_in_format')
    const moved = await patchDeck(db, me, x.id, { ...edit, archetypeId: a.rakdos })
    expect(moved).toMatchObject({ format: 'pioneer', archetype: { id: a.rakdos }, version: 2 })
  })

  it('refuses a format change once the deck has a match: 422 deck_format_locked', async () => {
    const f = await fail(
      patchDeck(db, me, d.used, {
        name: 'A Used Burn',
        format: 'pioneer',
        archetypeId: a.rakdos,
        version: 1,
      }),
    )
    expect([f.code, firstFieldCode(f)]).toEqual(['validation_failed', DECK_FORMAT_LOCKED])
    expect(f.fieldErrors?.format).toBeDefined()
    // The same format, or none, is not a change: other edits still work.
    const same = await patchDeck(db, me, d.used, {
      name: 'A Used Burn',
      format: 'modern',
      archetypeId: a.burn,
      version: 1,
    })
    expect(same).toMatchObject({ format: 'modern', version: 2 })
  })

  it('refuses an archetype outside the deck’s format', async () => {
    const x = await fresh()
    const f = await fail(patchDeck(db, me, x.id, { name: 'x', archetypeId: a.rakdos, version: 1 }))
    expect(firstFieldCode(f)).toBe('archetype_not_in_format')
  })

  it.each([
    ['an admin on another player’s deck → 403', viewer(m.admin, 'admin'), d.used, 'forbidden'],
    ['another team’s deck → 404', me, d.other, 'not_found'],
    ['a non-UUID id → 404', me, 'deck-1', 'not_found'],
  ] as const)('%s', async (_, who, deckId, code) => {
    // DESIGN_SYSTEM §8 fixed error text (#288).
    const message =
      code === 'forbidden'
        ? 'You can only change your own decks.'
        : 'We can’t find that deck. It may have been deleted.'
    const patched = await caught(patchDeck(db, who, deckId, { archived: true, version: 1 }))
    expect([patched?.code, patched?.message]).toEqual([code, message])
    const deleted = await caught(deleteDeck(db, who, deckId))
    expect([deleted?.code, deleted?.message]).toEqual([code, message])
  })
})

describe('deleteDeck', () => {
  it('deletes an unused deck and clears it as the remembered deck', async () => {
    const x = await createDeck(db, me, { name: 'Delete Me', format: 'modern', archetypeId: a.burn })
    await setLastDeck(db, me, x.id)
    await deleteDeck(db, me, x.id)
    const { rows } = await db.execute(sql`SELECT 1 FROM deck WHERE id = ${x.id}`)
    expect(rows).toHaveLength(0)
    const [pref] = await db
      .select()
      .from(memberPreference)
      .where(sql`membership_id = ${m.me}`)
    expect(pref?.lastDeckId).toBeNull()
  })

  it('keeps a deck with matches: 409 in_use with deck_has_matches', async () => {
    const f = await fail(deleteDeck(db, me, d.used))
    expect(f).toEqual({
      code: 'in_use',
      fieldErrors: { id: [expect.objectContaining({ code: 'deck_has_matches' })] },
    })
    const { rows } = await db.execute(sql`SELECT 1 FROM deck WHERE id = ${d.used}`)
    expect(rows).toHaveLength(1)
  })
})

describe('deleteDeck racing a match save', () => {
  it('waits for the in-flight save, then refuses with 409 in_use', async () => {
    const x = await createDeck(db, me, { name: 'Racing', format: 'modern', archetypeId: a.burn })
    const saver = await pool.connect()
    try {
      // What createMatch does: share-lock the deck, then insert the match.
      await saver.query('BEGIN')
      await saver.query('SELECT 1 FROM deck WHERE id = $1 FOR SHARE', [x.id])
      await saver.query(
        `INSERT INTO match (team_id, reporter_membership_id, deck_id, format, own_archetype_id,
           opponent_status, entry_mode, outcome)
         VALUES ($1, $2, $3, 'modern', $4, 'unknown', 'match_only', 'W')`,
        [teams.a, m.me, x.id, a.burn],
      )
      const deleting = fail(deleteDeck(db, me, x.id))
      await new Promise((r) => setTimeout(r, 200))
      await saver.query('COMMIT')
      expect((await deleting).code).toBe('in_use')
    } finally {
      saver.release()
    }
  })
})

describe('setLastDeck', () => {
  it('remembers the caller’s own active deck, and can change it', async () => {
    await setLastDeck(db, me, d.used)
    const x = await createDeck(db, me, { name: 'Second', format: 'modern', archetypeId: a.burn })
    await setLastDeck(db, me, x.id)
    const [pref] = await db
      .select()
      .from(memberPreference)
      .where(sql`membership_id = ${m.me}`)
    expect(pref?.lastDeckId).toBe(x.id)
  })

  it.each([
    ['archived', d.archived],
    ['a teammate’s', d.mate],
    ['another team’s', d.other],
    ['not a UUID', 'deck-1'],
  ])('refuses a deck that is %s (422)', async (_, deckId) => {
    expect(firstFieldCode(await fail(setLastDeck(db, me, deckId)))).toBe('deck_not_available')
  })
})

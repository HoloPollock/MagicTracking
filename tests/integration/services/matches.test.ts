import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'
import type { FieldErrors } from '../../../shared/contracts/errors'
import { matchSchema, type CreateMatchRequest } from '../../../shared/contracts/matches'
import { user } from '../../../server/db/schema/auth'
import { archetype, deck } from '../../../server/db/schema/catalog'
import { membership, team } from '../../../server/db/schema/team'
import { createMatch } from '../../../server/services/matches'
import { AppError } from '../../../server/utils/errors'

const pool = new pg.Pool({ connectionString: inject('databaseUrl'), max: 8 })
const db = drizzle(pool)
const run = Math.random().toString(36).slice(2, 8)
const u = (k: string) => ({ id: `mt-${k}-${run}` })
const id = () => randomUUID()
const teams = { a: id(), b: id() }
const m = { me: id(), mate: id(), gone: id(), other: id() }
const a = { burn: id(), murktide: id(), rakdos: id(), otherBurn: id() }
const d = { burn: id(), archived: id(), mate: id(), other: id(), failing: id() }

type Failure = { code: string; fieldErrors?: FieldErrors | undefined }
const fail = (p: Promise<unknown>): Promise<Failure> =>
  p.then(
    () => ({ code: 'resolved' }),
    (e: unknown) =>
      e instanceof AppError ? { code: e.code, fieldErrors: e.fieldErrors } : { code: String(e) },
  )

const request = (over: Partial<CreateMatchRequest> = {}): CreateMatchRequest => ({
  deckId: d.burn,
  opponent: { kind: 'known', archetypeId: a.murktide },
  result: { mode: 'games', games: ['W', 'L', 'W'] },
  note: '<b>close</b> game 3',
  idempotencyKey: randomUUID(),
  ...over,
})
const count = async (table: string, where: ReturnType<typeof sql>) =>
  Number(
    (
      await db.execute<{ n: string }>(
        sql`SELECT count(*) AS n FROM ${sql.raw(table)} WHERE ${where}`,
      )
    ).rows[0]?.n,
  )

beforeAll(async () => {
  for (const k of ['me', 'mate', 'gone', 'other']) {
    await db
      .insert(user)
      .values({ id: u(k).id, name: 'Player', email: `google-${u(k).id}@users.invalid` })
  }
  await db.insert(team).values([
    { id: teams.a, name: `Matches A ${run}` },
    { id: teams.b, name: `Matches B ${run}` },
  ])
  await db.insert(membership).values([
    { id: m.me, teamId: teams.a, userId: u('me').id, displayName: 'Test Me' },
    { id: m.mate, teamId: teams.a, userId: u('mate').id, displayName: 'Test Mate' },
    {
      id: m.gone,
      teamId: teams.a,
      userId: u('gone').id,
      displayName: 'Test Gone',
      status: 'removed',
      removedAt: new Date(),
    },
    { id: m.other, teamId: teams.b, userId: u('other').id, displayName: 'Test Other' },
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
  const dk = (did: string, teamId: string, owner: string, archetypeId: string, extra = {}) => ({
    id: did,
    teamId,
    ownerMembershipId: owner,
    name: `Deck ${did.slice(0, 4)}`,
    format: 'modern',
    archetypeId,
    ...extra,
  })
  await db
    .insert(deck)
    .values([
      { ...dk(d.burn, teams.a, m.me, a.burn), name: 'Boros Burn' },
      dk(d.archived, teams.a, m.me, a.burn, { archivedAt: new Date() }),
      dk(d.mate, teams.a, m.mate, a.burn),
      dk(d.other, teams.b, m.other, a.otherBurn),
      dk(d.failing, teams.a, m.me, a.burn),
    ])
  // Rollback test: game inserts fail only for matches on this test's own deck.
  await db.execute(
    sql.raw(`
    CREATE OR REPLACE FUNCTION mt_fail_${run}() RETURNS trigger AS $$
    BEGIN
      IF EXISTS (SELECT 1 FROM match WHERE id = NEW.match_id AND deck_id = '${d.failing}') AND NEW.ordinal = 2 THEN
        RAISE EXCEPTION 'injected game failure';
      END IF;
      RETURN NEW;
    END $$ LANGUAGE plpgsql;
    CREATE TRIGGER mt_fail_${run} BEFORE INSERT ON game FOR EACH ROW EXECUTE FUNCTION mt_fail_${run}();`),
  )
})

afterAll(async () => {
  await db.execute(
    sql.raw(
      `DROP TRIGGER IF EXISTS mt_fail_${run} ON game; DROP FUNCTION IF EXISTS mt_fail_${run}();`,
    ),
  )
  for (const t of Object.values(teams)) {
    await db.execute(
      sql`DELETE FROM idempotency_record WHERE actor_membership_id IN (SELECT id FROM membership WHERE team_id = ${t})`,
    )
    await db.execute(sql`DELETE FROM match WHERE team_id = ${t}`)
    await db.execute(sql`DELETE FROM deck WHERE team_id = ${t}`)
    await db.execute(sql`DELETE FROM archetype WHERE team_id = ${t}`)
    await db.execute(sql`DELETE FROM membership WHERE team_id = ${t}`)
    await db.execute(sql`DELETE FROM team WHERE id = ${t}`)
  }
  await db.execute(sql`DELETE FROM "user" WHERE id LIKE ${`mt-%-${run}`}`)
  await pool.end()
})

describe('createMatch', () => {
  it('saves a games match with server-derived player, format, archetype, and time', async () => {
    const before = Date.now()
    const saved = matchSchema.parse(await createMatch(db, u('me'), request()))
    expect(saved).toMatchObject({
      reporter: { membershipId: m.me, displayName: 'Test Me' },
      deck: { id: d.burn, name: 'Boros Burn' },
      format: 'modern',
      ownArchetype: { id: a.burn, displayName: 'Burn' },
      opponent: { kind: 'known', archetype: { id: a.murktide, displayName: 'Murktide' } },
      mode: 'games',
      games: ['W', 'L', 'W'],
      outcome: 'W',
      note: '<b>close</b> game 3',
      version: 1,
    })
    expect(Date.parse(saved.loggedAt)).toBeGreaterThan(before - 60_000)
    const { rows } = await db.execute<{ team_id: string; note: string }>(
      sql`SELECT team_id, note FROM match WHERE id = ${saved.id}`,
    )
    // Stored as plain text, exactly as typed.
    expect(rows[0]).toEqual({ team_id: teams.a, note: '<b>close</b> game 3' })
    const games = await db.execute<{ ordinal: number; result: string }>(
      sql`SELECT ordinal, result FROM game WHERE match_id = ${saved.id} ORDER BY ordinal`,
    )
    expect(games.rows).toEqual([
      { ordinal: 1, result: 'W' },
      { ordinal: 2, result: 'L' },
      { ordinal: 3, result: 'W' },
    ])
  })

  it('stores an Unknown opponent as unknown with no archetype, and match-only with no games', async () => {
    const saved = await createMatch(
      db,
      u('me'),
      request({
        opponent: { kind: 'unknown' },
        result: { mode: 'match_only', outcome: 'D' },
        note: undefined,
      }),
    )
    expect(saved).toMatchObject({
      opponent: { kind: 'unknown' },
      mode: 'match_only',
      games: [],
      outcome: 'D',
      note: null,
    })
    const { rows } = await db.execute(
      sql`SELECT opponent_status, opponent_archetype_id FROM match WHERE id = ${saved.id}`,
    )
    expect(rows[0]).toEqual({ opponent_status: 'unknown', opponent_archetype_id: null })
    expect(await count('game', sql`match_id = ${saved.id}`)).toBe(0)
  })

  describe('idempotency', () => {
    it('an identical retry returns the original response and stores nothing new', async () => {
      const req = request()
      const first = await createMatch(db, u('me'), req)
      // Same request, keys in another order: still identical.
      const reordered = {
        idempotencyKey: req.idempotencyKey,
        note: req.note,
        result: req.result,
        opponent: req.opponent,
        deckId: req.deckId,
      }
      expect(await createMatch(db, u('me'), reordered)).toEqual(first)
      expect(await count('match', sql`id = ${first.id}`)).toBe(1)
      expect(await count('idempotency_record', sql`key = ${req.idempotencyKey}`)).toBe(1)
    })

    it('keeps the note only on the match, treats an omitted drawConfirmed as false, and replays after archiving', async () => {
      const req = request({ deckId: d.burn, result: { mode: 'games', games: ['W'] } })
      const first = await createMatch(db, u('me'), req)
      const { rows } = await db.execute<{ response: string }>(
        sql`SELECT response::text AS response FROM idempotency_record WHERE key = ${req.idempotencyKey}`,
      )
      expect(rows[0]?.response).not.toContain('close')
      expect(
        await createMatch(db, u('me'), {
          ...req,
          result: { mode: 'games', games: ['W'], drawConfirmed: false },
        }),
      ).toEqual(first)
      await db.execute(sql`UPDATE deck SET archived_at = now() WHERE id = ${d.burn}`)
      try {
        expect(await createMatch(db, u('me'), req)).toEqual(first)
      } finally {
        await db.execute(sql`UPDATE deck SET archived_at = NULL WHERE id = ${d.burn}`)
      }
    })

    it('the same key with a different body → 409 idempotency_conflict', async () => {
      const req = request()
      await createMatch(db, u('me'), req)
      expect((await fail(createMatch(db, u('me'), { ...req, note: 'changed' }))).code).toBe(
        'idempotency_conflict',
      )
    })

    it('keys are scoped per member', async () => {
      const key = randomUUID()
      const mine = await createMatch(db, u('me'), request({ idempotencyKey: key }))
      const mates = await createMatch(
        db,
        u('mate'),
        request({ idempotencyKey: key, deckId: d.mate }),
      )
      expect(mates.id).not.toBe(mine.id)
    })

    it('six simultaneous requests with one key save exactly one match', async () => {
      const req = request()
      const results = await Promise.all(
        Array.from({ length: 6 }, () => createMatch(db, u('me'), req)),
      )
      expect(new Set(results.map((r) => r.id)).size).toBe(1)
      expect(await count('idempotency_record', sql`key = ${req.idempotencyKey}`)).toBe(1)
      expect(await count('match', sql`id = ${results[0]?.id}`)).toBe(1)
    })
  })

  describe('rules', () => {
    it('a result the domain rejects → 422 invalid_result with its field codes; nothing stored', async () => {
      const req = request({ result: { mode: 'games', games: ['W', 'W', 'D'] } })
      expect(await fail(createMatch(db, u('me'), req))).toEqual({
        code: 'invalid_result',
        fieldErrors: {
          'games.2': [expect.objectContaining({ code: 'games_after_match_decided' })],
        },
      })
      expect(await count('idempotency_record', sql`key = ${req.idempotencyKey}`)).toBe(0)
    })

    it.each([
      ['no session', null, {}, 'unauthenticated'],
      ['a removed member', u('gone'), {}, 'access_removed'],
      // Access is checked before the result rules.
      [
        'a removed member with a bad result',
        u('gone'),
        { result: { mode: 'games', games: [] } },
        'access_removed',
      ],
      ['a teammate’s deck', u('me'), { deckId: d.mate }, 'forbidden'],
      ['another team’s deck', u('me'), { deckId: d.other }, 'not_found'],
      ['a deck id that is not a UUID', u('me'), { deckId: 'deck-1' }, 'not_found'],
    ] as const)('%s → %s', async (_, who, over, code) => {
      expect(
        (await fail(createMatch(db, who, request(over as Partial<CreateMatchRequest>)))).code,
      ).toBe(code)
    })

    it.each([
      ['an archived deck', { deckId: d.archived }, 'deckId', 'deck_archived'],
      [
        'another format’s archetype',
        { opponent: { kind: 'known', archetypeId: a.rakdos } },
        'opponent.archetypeId',
        'archetype_not_in_format',
      ],
      [
        'another team’s archetype',
        { opponent: { kind: 'known', archetypeId: a.otherBurn } },
        'opponent.archetypeId',
        'archetype_not_in_format',
      ],
      [
        'a non-UUID archetype',
        { opponent: { kind: 'known', archetypeId: 'x' } },
        'opponent.archetypeId',
        'archetype_not_in_format',
      ],
    ] as const)('%s → 422 validation_failed on %s', async (_, over, path, fieldCode) => {
      const err = await fail(createMatch(db, u('me'), request(over as Partial<CreateMatchRequest>)))
      expect(err.code).toBe('validation_failed')
      expect(err.fieldErrors?.[path]?.[0]?.code).toBe(fieldCode)
    })

    it('a failure inserting games rolls back the match and the idempotency record', async () => {
      const req = request({ deckId: d.failing })
      await expect(createMatch(db, u('me'), req)).rejects.toThrow()
      expect(await count('match', sql`deck_id = ${d.failing}`)).toBe(0)
      expect(await count('idempotency_record', sql`key = ${req.idempotencyKey}`)).toBe(0)
    })
  })
})

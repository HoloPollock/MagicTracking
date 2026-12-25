import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { FieldErrors } from '../../../shared/contracts/errors'
import {
  createMatchRequestSchema,
  editMatchRequestSchema,
  matchResponseSchema,
  matchSchema,
  matchListPageSchema,
  type CreateMatchRequest,
  type EditMatchRequest,
} from '../../../shared/contracts/matches'
import { reportFiltersSchema } from '../../../shared/contracts/reports'
import {
  OPPONENT_MEMBER_INVALID,
  OPPONENT_MEMBER_SELF,
} from '../../../shared/domain/teammate-opponent'
import { user } from '../../../server/db/schema/auth'
import { archetype, deck } from '../../../server/db/schema/catalog'
import { membership, team } from '../../../server/db/schema/team'
import type { ResolvedMembership } from '../../../server/policies/membership'
import { eraseMember, FORMER_MEMBER } from '../../../server/cli/erase-member'
import { setFlag } from '../../../server/cli/set-flag'
import { getMatch, listMatches } from '../../../server/services/match-list'
import { createMatch, editMatch } from '../../../server/services/matches'
import { readSummary } from '../../../server/services/reports'
import { AppError } from '../../../server/utils/errors'
import { hashRequest } from '../../../server/services/idempotency'
import { failAtCommit } from '../db/fail-at-commit'
import { databaseUrl } from '../db/test-database'

// The timeout turns a query that waits for a connection its own transaction holds into an error.
const pool = new pg.Pool({ connectionString: databaseUrl, max: 8, connectionTimeoutMillis: 4000 })
const db = drizzle(pool)
const run = Math.random().toString(36).slice(2, 8)
const u = (k: string) => ({ id: `mt-${k}-${run}` })
const id = () => randomUUID()
const teams = { a: id(), b: id() }
const m = { me: id(), mate: id(), gone: id(), other: id(), leaving: id(), erased: id() }
const a = { burn: id(), murktide: id(), rakdos: id(), otherBurn: id() }
const d = { burn: id(), archived: id(), mate: id(), other: id(), failing: id(), edit: id() }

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
  for (const k of ['me', 'mate', 'gone', 'other', 'leaving', 'erased']) {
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
    { id: m.leaving, teamId: teams.a, userId: u('leaving').id, displayName: 'Test Leaving' },
    { id: m.erased, teamId: teams.a, userId: u('erased').id, displayName: 'Test Erased' },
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
      dk(d.edit, teams.a, m.me, a.burn),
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
    const saved = matchSchema.parse(await createMatch(db, u('me'), teams.a, request()))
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
      teams.a,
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
    // Literal operation names in these tests: a renamed one would orphan every stored record.
    const recordOf = async (key: string) =>
      (
        await db.execute(
          sql`SELECT operation, request_hash FROM idempotency_record WHERE key = ${key}`,
        )
      ).rows

    it('an identical retry returns the original response and stores nothing new', async () => {
      const req = request()
      const first = await createMatch(db, u('me'), teams.a, req)
      // Same request, keys in another order: still identical.
      const reordered = {
        idempotencyKey: req.idempotencyKey,
        note: req.note,
        result: req.result,
        opponent: req.opponent,
        deckId: req.deckId,
      }
      expect(await createMatch(db, u('me'), teams.a, reordered)).toEqual(first)
      expect(await count('match', sql`id = ${first.id}`)).toBe(1)
      const { idempotencyKey, ...hashed } = req
      const hash = hashRequest({ ...hashed, result: { ...req.result, drawConfirmed: false } })
      expect(await recordOf(idempotencyKey)).toEqual([
        { operation: 'match.create', request_hash: hash },
      ])
    })

    it('stores the plain request hash for a match-only result too', async () => {
      const req = request({ result: { mode: 'match_only', outcome: 'W' } })
      await createMatch(db, u('me'), teams.a, req)
      const { idempotencyKey, ...hashed } = req
      expect(await recordOf(idempotencyKey)).toEqual([
        { operation: 'match.create', request_hash: hashRequest(hashed) },
      ])
    })

    it('replays a match saved before match details existed with them unspecified (#548)', async () => {
      const req = request()
      const first = await createMatch(db, u('me'), teams.a, req)
      expect(first).toMatchObject({ platform: null, playContext: null, playDraw: null })
      await db.execute(sql`UPDATE idempotency_record
        SET response = response - 'platform' - 'playContext' - 'playDraw'
        WHERE key = ${req.idempotencyKey}`)
      expect(await createMatch(db, u('me'), teams.a, req)).toEqual(first)
    })

    it('keeps the note only on the match, treats an omitted drawConfirmed as false, and replays after archiving', async () => {
      const req = request({ deckId: d.burn, result: { mode: 'games', games: ['W'] } })
      const first = await createMatch(db, u('me'), teams.a, req)
      const { rows } = await db.execute<{ response: string }>(
        sql`SELECT response::text AS response FROM idempotency_record WHERE key = ${req.idempotencyKey}`,
      )
      expect(rows[0]?.response).not.toContain('close')
      expect(
        await createMatch(db, u('me'), teams.a, {
          ...req,
          result: { mode: 'games', games: ['W'], drawConfirmed: false },
        }),
      ).toEqual(first)
      await db.execute(sql`UPDATE deck SET archived_at = now() WHERE id = ${d.burn}`)
      try {
        expect(await createMatch(db, u('me'), teams.a, req)).toEqual(first)
      } finally {
        await db.execute(sql`UPDATE deck SET archived_at = NULL WHERE id = ${d.burn}`)
      }
    })

    it('the same key with a different body → 409 idempotency_conflict', async () => {
      const req = request()
      await createMatch(db, u('me'), teams.a, req)
      expect(
        (await fail(createMatch(db, u('me'), teams.a, { ...req, note: 'changed' }))).code,
      ).toBe('idempotency_conflict')
    })

    it('keys are scoped per member', async () => {
      const key = randomUUID()
      const mine = await createMatch(db, u('me'), teams.a, request({ idempotencyKey: key }))
      const mates = await createMatch(
        db,
        u('mate'),
        teams.a,
        request({ idempotencyKey: key, deckId: d.mate }),
      )
      expect(mates.id).not.toBe(mine.id)
    })

    it('six simultaneous requests with one key save exactly one match', async () => {
      const req = request()
      const results = await Promise.all(
        Array.from({ length: 6 }, () => createMatch(db, u('me'), teams.a, req)),
      )
      expect(new Set(results.map((r) => r.id)).size).toBe(1)
      expect(await count('idempotency_record', sql`key = ${req.idempotencyKey}`)).toBe(1)
      expect(await count('match', sql`id = ${results[0]?.id}`)).toBe(1)
    })
  })

  describe('rules', () => {
    it('a result the domain rejects → 422 invalid_result with its field codes; nothing stored', async () => {
      const req = request({ result: { mode: 'games', games: ['W', 'W', 'D'] } })
      expect(await fail(createMatch(db, u('me'), teams.a, req))).toEqual({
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
        (await fail(createMatch(db, who, teams.a, request(over as Partial<CreateMatchRequest>))))
          .code,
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
      const err = await fail(
        createMatch(db, u('me'), teams.a, request(over as Partial<CreateMatchRequest>)),
      )
      expect(err.code).toBe('validation_failed')
      expect(err.fieldErrors?.[path]?.[0]?.code).toBe(fieldCode)
    })

    it('a failure inserting games rolls back the match and the idempotency record', async () => {
      const req = request({ deckId: d.failing })
      await expect(createMatch(db, u('me'), teams.a, req)).rejects.toThrow()
      expect(await count('match', sql`deck_id = ${d.failing}`)).toBe(0)
      expect(await count('idempotency_record', sql`key = ${req.idempotencyKey}`)).toBe(0)
    })

    it.each(['match', 'idempotency_record'] as const)(
      'a save whose %s row fails at commit leaves neither a match nor a record',
      async (table) => {
        const req = request({ note: `fails at commit ${table} ${run}` })
        const row = {
          match: `NEW.note = '${req.note}'`,
          idempotency_record: `NEW.key = '${req.idempotencyKey}'`,
        }
        await failAtCommit(db, table, row[table], async () => {
          const error = await caught(createMatch(db, u('me'), teams.a, req))
          expect(
            await count('idempotency_record', sql`key = ${req.idempotencyKey}`),
            'retry record left behind',
          ).toBe(0)
          expect(await count('match', sql`note = ${req.note}`), 'match left behind').toBe(0)
          expect(error?.message).toContain('Failed query: commit')
        })
      },
    )
  })
})

describe('editMatch (#174)', () => {
  const as = (membershipId: string, role: ResolvedMembership['role'] = 'member') => ({
    membershipId,
    teamId: teams.a,
    role,
    displayName: 'Viewer',
  })
  const me = as(m.me)
  const log = (over: Partial<CreateMatchRequest> = {}) =>
    createMatch(db, u('me'), teams.a, request({ deckId: d.edit, ...over }))
  const edit = (over: Partial<EditMatchRequest> = {}): EditMatchRequest => ({
    opponent: { kind: 'known', archetypeId: a.burn },
    result: { mode: 'games', games: ['L', 'W', 'L'] },
    note: 'edited',
    version: 1,
    ...over,
  })
  /** Everything stored for a match, games included, to prove a failed edit changed nothing. */
  const stored = async (matchId: string) => ({
    row: (await db.execute(sql`SELECT * FROM match WHERE id = ${matchId}`)).rows[0],
    games: (
      await db.execute(sql`SELECT ordinal, result FROM game WHERE match_id = ${matchId} ORDER BY 1`)
    ).rows,
  })

  it('replaces opponent, result, and note; keeps deck, format, archetype, and logged-at', async () => {
    const saved = await log()
    const edited = matchResponseSchema.parse(await editMatch(db, me, saved.id, edit()))
    expect(edited).toMatchObject({
      id: saved.id,
      reporter: saved.reporter,
      deck: saved.deck,
      format: saved.format,
      ownArchetype: saved.ownArchetype,
      loggedAt: saved.loggedAt,
      opponent: { kind: 'known', archetype: { id: a.burn, displayName: 'Burn' } },
      mode: 'games',
      games: ['L', 'W', 'L'],
      outcome: 'L',
      note: 'edited',
      version: 2,
      isOwn: true,
    })
    expect(edited.updatedAt).not.toBe(saved.updatedAt)
    expect((await stored(saved.id)).games).toHaveLength(3)

    // Games → match-only leaves no game rows; an omitted note clears it.
    const again = await editMatch(db, me, saved.id, {
      opponent: { kind: 'unknown' },
      result: { mode: 'match_only', outcome: 'D' },
      version: 2,
    })
    expect(again).toMatchObject({ mode: 'match_only', games: [], outcome: 'D', note: null })
    expect(again.version).toBe(3)
    expect((await stored(saved.id)).games).toHaveLength(0)
  })

  it('applies the create rules; a rejected edit changes nothing', async () => {
    const saved = await log()
    const before = await stored(saved.id)
    const cases: [EditMatchRequest['result'], string, string][] = [
      [{ mode: 'games', games: ['W', 'W', 'L'] }, 'games.2', 'games_after_match_decided'],
      [{ mode: 'games', games: ['W', 'L'] }, 'drawConfirmed', 'draw_confirmation_required'],
      [{ mode: 'games', games: [] }, 'games', 'games_required'],
    ]
    for (const [result, path, code] of cases) {
      const f = await fail(editMatch(db, me, saved.id, edit({ result })))
      expect(f.code).toBe('invalid_result')
      expect(f.fieldErrors?.[path]?.map((e) => e.code)).toContain(code)
    }
    // Match-only needs an explicit outcome; server-derived fields are not part of an edit.
    for (const bad of [
      { ...edit(), result: { mode: 'match_only' } },
      { ...edit(), deckId: d.burn },
      { ...edit(), format: 'modern' },
      { ...edit(), loggedAt: new Date().toISOString() },
      { ...edit(), playerId: m.mate },
    ]) {
      expect(editMatchRequestSchema.safeParse(bad).success).toBe(false)
    }
    expect(await stored(saved.id)).toEqual(before)
  })

  it("checks a known opponent against the match's recorded format, in the team", async () => {
    const saved = await log()
    const before = await stored(saved.id)
    for (const archetypeId of [a.rakdos, a.otherBurn, id(), 'not-a-uuid']) {
      const f = await fail(
        editMatch(db, me, saved.id, edit({ opponent: { kind: 'known', archetypeId } })),
      )
      expect(f.code).toBe('validation_failed')
      expect(f.fieldErrors?.['opponent.archetypeId']?.[0]?.code).toBe('archetype_not_in_format')
    }
    expect(await stored(saved.id)).toEqual(before)
    // The match's format, not the deck's: `match_deck_fk` (deck id, team, format) keeps them equal.
    const fine = await editMatch(db, me, saved.id, edit())
    expect(fine.opponent).toMatchObject({ archetype: { id: a.burn } })
  })

  it('a failure writing games rolls back the whole edit', async () => {
    const saved = await createMatch(
      db,
      u('me'),
      teams.a,
      request({ deckId: d.failing, result: { mode: 'match_only', outcome: 'W' } }),
    )
    const before = await stored(saved.id)
    expect((await fail(editMatch(db, me, saved.id, edit()))).code).toMatch(/insert into "game"/)
    expect(await stored(saved.id)).toEqual(before)
  })

  it('a stale version → 409 stale_edit; of two concurrent edits at one version, one wins', async () => {
    const saved = await log()
    const before = await stored(saved.id)
    expect((await fail(editMatch(db, me, saved.id, edit({ version: 7 })))).code).toBe('stale_edit')
    expect(await stored(saved.id)).toEqual(before)

    const outcomes = await Promise.all([
      fail(editMatch(db, me, saved.id, edit({ note: 'tab one' }))),
      fail(editMatch(db, me, saved.id, edit({ note: 'tab two' }))),
    ])
    expect(outcomes.map((o) => o.code).sort()).toEqual(['resolved', 'stale_edit'])
    expect(before.row).toMatchObject({ version: 1 })
    expect((await stored(saved.id)).row).toMatchObject({ version: 2 })
  })

  it("teammates, admins included, get 403; another team's, missing, or malformed id → 404", async () => {
    const saved = await log()
    const denied = await caught(editMatch(db, as(m.mate, 'admin'), saved.id, edit()))
    expect([denied?.code, denied?.message]).toEqual([
      'forbidden',
      'Only the member who logged this match can change it.',
    ])
    const other = { ...as(m.other, 'admin'), teamId: teams.b }
    for (const [who, matchId] of [
      [other, saved.id],
      [me, id()],
      [me, 'abc'],
    ] as const) {
      const gone = await caught(editMatch(db, who, matchId, edit()))
      expect([gone?.code, gone?.message]).toEqual([
        'not_found',
        'We can’t find that match. It may have been deleted.',
      ])
    }
  })

  it('reports follow the edit', async () => {
    const filters = reportFiltersSchema.parse({ view: 'my', deck: d.edit })
    const saved = await log({ result: { mode: 'match_only', outcome: 'W' } })
    const before = await readSummary(db, me, filters)
    await editMatch(db, me, saved.id, edit({ result: { mode: 'match_only', outcome: 'L' } }))
    const after = await readSummary(db, me, filters)
    expect(after).toMatchObject({
      wins: before.wins - 1,
      losses: before.losses + 1,
      total: before.total,
    })
  })
})

describe('teammate opponent (#419)', () => {
  const me = { membershipId: m.me, teamId: teams.a, role: 'member' as const, displayName: 'Me' }
  const log = (opponentMember?: string) =>
    createMatch(db, u('me'), teams.a, request({ deckId: d.edit, opponentMember }))
  const edit = (version: number, opponentMember?: string): EditMatchRequest => ({
    opponent: { kind: 'unknown' },
    result: { mode: 'match_only', outcome: 'L' },
    version,
    opponentMember,
  })
  const storedTeammate = async (matchId: string) =>
    (
      await db.execute<{ id: string | null }>(
        sql`SELECT opponent_member_id AS id FROM match WHERE id = ${matchId}`,
      )
    ).rows[0]?.id
  const invalid = {
    code: 'validation_failed',
    fieldErrors: { opponentMember: [expect.anything()] },
  }

  it('stores and returns an active teammate on create, get, and list; none is null', async () => {
    const saved = await log(m.mate)
    expect(matchSchema.parse(saved).opponentMember).toEqual({
      membershipId: m.mate,
      displayName: 'Test Mate',
    })
    expect(await storedTeammate(saved.id)).toBe(m.mate)
    expect((await getMatch(db, me, saved.id)).opponentMember).toEqual(saved.opponentMember)
    const listed = await listMatches(
      db,
      me,
      reportFiltersSchema.parse({ view: 'my', deck: d.edit }),
      matchListPageSchema.parse({ limit: 50 }),
    )
    expect(listed.items.find((i) => i.id === saved.id)?.opponentMember).toEqual(
      saved.opponentMember,
    )
    const plain = await log()
    expect(plain.opponentMember).toBeNull()
    expect((await getMatch(db, me, plain.id)).opponentMember).toBeNull()
  })

  it('rejects self, a removed member, another team, and unknown ids with 422 on opponentMember', async () => {
    const self = await fail(log(m.me))
    expect(self).toEqual({
      code: 'validation_failed',
      fieldErrors: { opponentMember: [expect.objectContaining({ code: OPPONENT_MEMBER_SELF })] },
    })
    // An uppercase copy of your own id is still you (Postgres compares uuids case-insensitively).
    expect(await fail(log(m.me.toUpperCase()))).toEqual(self)
    for (const bad of [m.gone, m.other, id(), 'not-a-uuid']) {
      const res = await fail(log(bad))
      expect(res).toMatchObject(invalid)
      expect(res.fieldErrors?.opponentMember?.[0]?.code).toBe(OPPONENT_MEMBER_INVALID)
    }
    // The same message for another team's member as for a missing one: no existence leak.
    const [other, missing] = await Promise.all([caught(log(m.other)), caught(log(id()))])
    expect(other?.message).toBe(missing?.message)
    expect(await count('match', sql`deck_id = ${d.edit} AND opponent_member_id = ${m.other}`)).toBe(
      0,
    )
  })

  it('a retry replays the original response, teammate included', async () => {
    const body = request({ deckId: d.edit, opponentMember: m.mate })
    const first = await createMatch(db, u('me'), teams.a, body)
    const again = await createMatch(db, u('me'), teams.a, body)
    expect(again).toEqual(first)
    expect(again.opponentMember?.membershipId).toBe(m.mate)
    // The contract lowercases the teammate id, so another letter case is the same request.
    const upper = createMatchRequestSchema.parse({ ...body, opponentMember: m.mate.toUpperCase() })
    expect(await createMatch(db, u('me'), teams.a, upper)).toEqual(first)
    expect(
      await fail(createMatch(db, u('me'), teams.a, { ...body, opponentMember: undefined })),
    ).toEqual({
      code: 'idempotency_conflict',
      fieldErrors: undefined,
    })
  })

  it('a replay after an edit returns the current match, not a mix of original and current (#434)', async () => {
    const body = request({ deckId: d.edit, opponentMember: m.mate, note: 'before' })
    const first = await createMatch(db, u('me'), teams.a, body)
    expect(await createMatch(db, u('me'), teams.a, body)).toEqual(first)

    await editMatch(db, me, first.id, { ...edit(first.version), note: 'after' })
    const { isOwn, ...current } = await getMatch(db, me, first.id)
    expect(isOwn).toBe(true)
    const replay = matchSchema.parse(await createMatch(db, u('me'), teams.a, body))
    expect(replay).toEqual(current)
    expect(replay).toMatchObject({
      version: first.version + 1,
      note: 'after',
      opponentMember: null,
      mode: 'match_only',
      outcome: 'L',
      games: [],
    })
    // Edited again with a teammate: the replay shows the current teammate and version.
    await editMatch(db, me, first.id, edit(first.version + 1, m.mate))
    expect(await createMatch(db, u('me'), teams.a, body)).toMatchObject({
      version: first.version + 2,
      note: null,
      opponentMember: { membershipId: m.mate },
    })
  })

  it('edit sets, keeps a since-removed teammate, rejects newly choosing one, and clears when omitted', async () => {
    const saved = await log()
    const set = await editMatch(db, me, saved.id, edit(1, m.leaving))
    expect(set.opponentMember).toEqual({ membershipId: m.leaving, displayName: 'Test Leaving' })

    await db.execute(
      sql`UPDATE membership SET status = 'removed', removed_at = now() WHERE id = ${m.leaving}`,
    )
    const kept = await editMatch(db, me, saved.id, edit(2, m.leaving))
    expect(kept.opponentMember?.membershipId).toBe(m.leaving)

    const other = await log()
    expect(await fail(editMatch(db, me, other.id, edit(1, m.leaving)))).toMatchObject(invalid)
    expect(await fail(editMatch(db, me, saved.id, edit(3, m.me)))).toEqual({
      code: 'validation_failed',
      fieldErrors: { opponentMember: [expect.objectContaining({ code: OPPONENT_MEMBER_SELF })] },
    })
    // Re-pointing from the stored removed teammate to a different removed member is refused.
    const repoint = await fail(editMatch(db, me, saved.id, edit(3, m.gone)))
    expect(repoint.fieldErrors?.opponentMember?.[0]?.code).toBe(OPPONENT_MEMBER_INVALID)
    expect(await storedTeammate(saved.id)).toBe(m.leaving)

    const cleared = await editMatch(db, me, saved.id, edit(3))
    expect(cleared.opponentMember).toBeNull()
    expect(await storedTeammate(saved.id)).toBeNull()
  })

  it('erasing a member keeps matches that name them, shown as Former member', async () => {
    const saved = await log(m.erased)
    expect(await eraseMember(db, m.erased)).toMatchObject({ status: 'erased' })
    const former = { membershipId: m.erased, displayName: FORMER_MEMBER }
    expect((await getMatch(db, me, saved.id)).opponentMember).toEqual(former)
    expect(await storedTeammate(saved.id)).toBe(m.erased)
  })

  it('a replay shows the teammate as stored now: erased is Former member, and no name is kept in the record', async () => {
    const leaving = id()
    await db
      .insert(user)
      .values({ id: `mt-rp-${run}`, name: 'P', email: `rp-${run}@users.invalid` })
    await db
      .insert(membership)
      .values({ id: leaving, teamId: teams.a, userId: `mt-rp-${run}`, displayName: 'Test Replay' })
    const body = request({ deckId: d.edit, opponentMember: leaving })
    const first = await createMatch(db, u('me'), teams.a, body)
    expect(first.opponentMember?.displayName).toBe('Test Replay')
    expect(await count('idempotency_record', sql`response::text LIKE ${'%Test Replay%'}`)).toBe(0)
    await eraseMember(db, leaving)
    expect((await createMatch(db, u('me'), teams.a, body)).opponentMember).toEqual({
      membershipId: leaving,
      displayName: FORMER_MEMBER,
    })
  })
})

describe('match details (#549)', () => {
  const me = { membershipId: m.me, teamId: teams.a, role: 'member' as const, displayName: 'Me' }
  const flag = (on: boolean) => setFlag(db, 'matchDetails', on, { scope: 'membership', id: m.me })
  beforeEach(() => flag(true))
  afterAll(() => flag(false))

  const details = { platform: 'magic_online', playContext: 'tournament', playDraw: 'draw' } as const
  const none = { platform: null, playContext: null, playDraw: null }
  // Each field alone, set to a value: any one of them must need the flag.
  const alone = [{ platform: 'paper' }, { playContext: 'testing' }, { playDraw: 'play' }] as const
  const body = (over: Partial<CreateMatchRequest> = {}) => request({ deckId: d.edit, ...over })
  const log = (over: Partial<CreateMatchRequest> = {}) =>
    createMatch(db, u('me'), teams.a, body(over))
  const edit = (version: number, over: Partial<EditMatchRequest> = {}): EditMatchRequest => ({
    opponent: { kind: 'unknown' },
    result: { mode: 'match_only', outcome: 'L' },
    version,
    ...over,
  })
  const row = async (matchId: string) =>
    (await db.execute(sql`SELECT * FROM match WHERE id = ${matchId}`)).rows[0]
  const noRoute = { code: 'not_found', message: 'No such API route', status: 404 }

  it('stores and returns them on create, get, and list; one alone leaves the others null', async () => {
    const saved = await log(details)
    expect(matchSchema.parse(saved)).toMatchObject(details)
    expect(await row(saved.id)).toMatchObject({
      platform: 'magic_online',
      play_context: 'tournament',
      play_draw: 'draw',
    })
    expect(await getMatch(db, me, saved.id)).toMatchObject(details)
    const plain = await log()
    expect(plain).toMatchObject(none)
    const listed = await listMatches(
      db,
      me,
      reportFiltersSchema.parse({ view: 'my', deck: d.edit }),
      matchListPageSchema.parse({ limit: 50 }),
    )
    expect(listed.items.find((i) => i.id === saved.id)).toMatchObject(details)
    expect(listed.items.find((i) => i.id === plain.id)).toMatchObject(none)
    for (const one of alone) expect(await log(one)).toMatchObject({ ...none, ...one })
  })

  it('an edit sets a detail, keeps an omitted one, and clears one sent as null', async () => {
    const saved = await log(details)
    const kept = await editMatch(db, me, saved.id, edit(1))
    expect(kept).toMatchObject({ ...details, outcome: 'L', version: 2 })
    const changed = await editMatch(
      db,
      me,
      saved.id,
      edit(2, { platform: 'paper', playContext: null }),
    )
    expect(changed).toMatchObject({ platform: 'paper', playContext: null, playDraw: 'draw' })
    expect(await editMatch(db, me, saved.id, edit(3, none))).toMatchObject(none)
  })

  it('a retry replays them; the same key with another detail, or without them, is a conflict', async () => {
    const req = body(details)
    const first = await createMatch(db, u('me'), teams.a, req)
    expect(await createMatch(db, u('me'), teams.a, req)).toEqual(first)
    expect(first).toMatchObject(details)
    const { platform, ...fewer } = req
    expect(platform).toBe('magic_online')
    for (const other of [{ ...req, platform: 'paper' as const }, fewer]) {
      expect((await fail(createMatch(db, u('me'), teams.a, other))).code).toBe(
        'idempotency_conflict',
      )
    }
    // Edited since: the replay is the current match.
    await editMatch(db, me, first.id, edit(1, { platform: null }))
    expect(await createMatch(db, u('me'), teams.a, req)).toMatchObject({
      ...details,
      platform: null,
      version: 2,
    })
  })

  it('with the flag off, a create with any detail is the unknown-route 404 and saves nothing', async () => {
    await flag(false)
    for (const one of alone) {
      const req = body(one)
      expect(await caught(createMatch(db, u('me'), teams.a, req))).toMatchObject(noRoute)
      expect(await count('idempotency_record', sql`key = ${req.idempotencyKey}`)).toBe(0)
    }
    const before = await count('match', sql`deck_id = ${d.edit}`)
    await caught(log(details))
    expect(await count('match', sql`deck_id = ${d.edit}`)).toBe(before)
    // On create, `null` is the same as omitted (the contract drops it), so it works as today.
    expect(await log(createMatchRequestSchema.parse({ ...body(), ...none }))).toMatchObject(none)
  })

  it('with the flag off, an edit with any detail is the same 404; one without keeps them', async () => {
    const saved = await log(details)
    await flag(false)
    const before = await row(saved.id)
    for (const one of [...alone, { platform: null }, { playContext: null }, { playDraw: null }]) {
      expect(await caught(editMatch(db, me, saved.id, edit(1, one)))).toMatchObject(noRoute)
    }
    expect(await row(saved.id)).toEqual(before)
    expect(await editMatch(db, me, saved.id, edit(1))).toMatchObject({ ...details, version: 2 })
  })

  it("a teammate's match, admin or not, is 403 and a stale version 409; neither changes a detail", async () => {
    const saved = await log(details)
    const before = await row(saved.id)
    await setFlag(db, 'matchDetails', true, { scope: 'membership', id: m.mate })
    try {
      for (const role of ['member', 'admin'] as const) {
        const mate = { ...me, membershipId: m.mate, role }
        expect((await fail(editMatch(db, mate, saved.id, edit(1, none)))).code).toBe('forbidden')
      }
    } finally {
      await setFlag(db, 'matchDetails', false, { scope: 'membership', id: m.mate })
    }
    expect((await fail(editMatch(db, me, saved.id, edit(7, none)))).code).toBe('stale_edit')
    expect(await row(saved.id)).toEqual(before)
  })
})

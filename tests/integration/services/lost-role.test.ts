import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { EraseRefused, eraseMember } from '../../../server/cli/erase-member'
import { user } from '../../../server/db/schema/auth'
import { archetype } from '../../../server/db/schema/catalog'
import { season } from '../../../server/db/schema/seasons'
import { invite, membership, team } from '../../../server/db/schema/team'
import type { ResolvedMembership } from '../../../server/policies/membership'
import { redeemInvite } from '../../../server/services/access'
import { mergeArchetype, renameArchetype } from '../../../server/services/archetypes'
import { createInvite, revokeInvite } from '../../../server/services/invites'
import { updateMember } from '../../../server/services/members'
import {
  createSeason,
  deleteSeason,
  editSeason,
  setTimeZone,
} from '../../../server/services/seasons'
import { leaveTeam } from '../../../server/services/teams'
import { AppError } from '../../../server/utils/errors'
import { LAST_ADMIN } from '../../../shared/contracts/team'
import { databaseUrl } from '../db/test-database'

const pool = new pg.Pool({ connectionString: databaseUrl, max: 5 })
const db = drizzle(pool)
const teamId = randomUUID()
const [caller, boss, burn, zoo, spring, ownLink, bossLink] = Array.from({ length: 7 }, () =>
  randomUUID(),
) as [string, string, string, string, string, string, string]

const asAdmin = (membershipId: string): ResolvedMembership => ({
  membershipId,
  teamId,
  role: 'admin',
  displayName: 'Admin',
})
/** The caller as the request resolved them: still an admin, whatever the row says by now. */
const resolved = asAdmin(caller)

const dates = { startsOn: '2027-06-01', endsOn: '2027-06-30' }
const writes: [string, (on?: NodePgDatabase) => Promise<unknown>][] = [
  [
    'create a season',
    (on = db) => createSeason(on, resolved, { format: 'modern', name: 'Summer', ...dates }),
  ],
  [
    'edit a season',
    (on = db) => editSeason(on, resolved, spring, { version: 0, name: 'Edited', ...dates }),
  ],
  ['delete a season', (on = db) => deleteSeason(on, resolved, spring, 0)],
  ['set the timezone', (on = db) => setTimeZone(on, resolved, { timeZone: 'America/New_York' })],
  ['rename an archetype', (on = db) => renameArchetype(on, resolved, burn, { displayName: 'Red' })],
  ['merge an archetype', (on = db) => mergeArchetype(on, resolved, burn, { targetId: zoo })],
  ['create an invite', (on = db) => createInvite(on, resolved, { expiresIn: 'never' })],
  ['revoke an invite', (on = db) => revokeInvite(on, resolved, bossLink)],
]

const outcome = (p: Promise<unknown>) =>
  p.then(
    () => 'saved',
    (e: unknown) => {
      if (e instanceof AppError) return Object.values(e.fieldErrors ?? {})[0]?.[0]?.code ?? e.code
      if (e instanceof EraseRefused) return e.message
      throw e
    },
  )
const setCaller = (values: Partial<typeof membership.$inferInsert>) =>
  db.update(membership).set(values).where(eq(membership.id, caller))
const demote = () => updateMember(db, asAdmin(boss), caller, { role: 'member' })
/** Everything the eight writes can change. */
const stored = () =>
  Promise.all([
    db.select().from(team),
    db.select().from(season).orderBy(season.id),
    db.select().from(archetype).orderBy(archetype.id),
    db.select().from(invite).orderBy(invite.id),
  ])
/** Resolves once `n` queries in this file's database wait for a lock. */
const waiting = (n: number) =>
  expect
    .poll(async () => {
      const { rows } = await db.execute(sql`SELECT 1 FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`)
      return rows.length
    })
    .toBe(n)

/** Both reach the caller's locked membership row before it is released; `first` is served first. */
async function queued(first: () => Promise<unknown>, second: () => Promise<unknown>) {
  let results: Promise<string[]> | undefined
  await db.transaction(async (tx) => {
    await tx.select().from(membership).where(eq(membership.id, caller)).for('update')
    const one = outcome(first())
    await waiting(1)
    results = Promise.all([one, outcome(second())])
    await waiting(2)
  })
  return results
}

beforeEach(async () => {
  for (const table of [season, archetype, invite, membership, team, user]) await db.delete(table)
  await db
    .insert(user)
    .values(['caller', 'joiner'].map((id) => ({ id, name: id, email: `${id}@users.invalid` })))
  await db.insert(team).values({ id: teamId, name: 'Lost role', timeZone: 'UTC' })
  await db.insert(membership).values([
    { id: caller, teamId, userId: 'caller', displayName: 'Caller', role: 'admin' },
    { id: boss, teamId, displayName: 'Boss', role: 'admin' },
  ])
  await db.insert(archetype).values(
    [burn, zoo].map((id) => ({
      id,
      teamId,
      format: 'modern',
      displayName: id,
      normalizedName: id,
      canonicalId: id,
    })),
  )
  await db.insert(season).values({
    id: spring,
    teamId,
    format: 'modern',
    name: 'Spring',
    startsOn: '2027-03-01',
    endsOn: '2027-04-30',
  })
  await db.insert(invite).values([
    { id: ownLink, teamId, creatorMembershipId: caller, tokenHash: ownLink },
    { id: bossLink, teamId, creatorMembershipId: boss, tokenHash: bossLink },
  ])
})
afterAll(() => pool.end())

describe('a role lost after the request resolved it', () => {
  it.each(writes)('%s: forbidden once demoted, and nothing is written', async (_, write) => {
    await setCaller({ role: 'member' })
    const before = await stored()
    expect(await outcome(write())).toBe('forbidden')
    expect(await stored()).toEqual(before)
  })

  it.each(writes)('%s: access_removed once removed, and nothing is written', async (_, write) => {
    await setCaller({ status: 'removed', removedAt: new Date() })
    const before = await stored()
    expect(await outcome(write())).toBe('access_removed')
    expect(await stored()).toEqual(before)
  })

  it('an admin demoted to team sharer revokes only their own links', async () => {
    await setCaller({ role: 'team_sharer' })
    const before = await stored()
    expect(await outcome(revokeInvite(db, resolved, bossLink))).toBe('forbidden')
    expect(await stored()).toEqual(before)
    expect(await outcome(revokeInvite(db, resolved, ownLink))).toBe('saved')
  })
})

describe('at the same time as the role is lost', () => {
  const leave = () => leaveTeam(db, resolved)
  const join = () =>
    redeemInvite(db, { id: 'joiner', displayName: 'Joiner' }, { inviteId: ownLink })
  let joined: unknown
  const joining = async () => {
    joined = await join()
  }
  const erase = () => eraseMember(db, caller)
  const joiner = () =>
    db
      .select({ role: membership.role, status: membership.status })
      .from(membership)
      .where(eq(membership.userId, 'joiner'))

  it.each(writes)('%s: finishes before or after a demotion', async (_, write) => {
    expect(await queued(demote, write)).toEqual(['saved', 'forbidden'])
    await setCaller({ role: 'admin' })
    expect(await queued(write, demote)).toEqual(['saved', 'saved'])
  })

  it.each(writes)('%s: finishes before or after the caller leaves', async (_, write) => {
    expect(await queued(leave, write)).toEqual(['saved', 'access_removed'])
    await setCaller({ status: 'active', removedAt: null })
    expect(await queued(write, leave)).toEqual(['saved', 'saved'])
  })

  describe.each([
    ['is demoted', demote],
    ['leaves', leave],
    ['is erased', erase],
  ])("a link's creator %s while someone joins with it", (_, lose) => {
    it('creator first: the join finds the link revoked', async () => {
      expect(await queued(lose, joining)).toEqual(['saved', 'saved'])
      expect(joined).toEqual({ outcome: 'revoked' })
      expect(await joiner()).toEqual([])
    })

    it('join first: both finish', async () => {
      expect(await queued(join, lose)).toEqual(['saved', 'saved'])
      expect(await joiner()).toEqual([{ role: 'member', status: 'active' }])
    })
  })

  describe.each([
    ['leaves', leave, LAST_ADMIN],
    ['is erased', erase, expect.stringContaining(`${caller} is the last active admin`)],
  ])("the team's only admin %s while someone joins with their link", (_, lose, refusal) => {
    const active = () =>
      db
        .select({ userId: membership.userId, role: membership.role })
        .from(membership)
        .where(eq(membership.status, 'active'))
        .orderBy(membership.userId)
    const emptiedAt = async () => (await db.select().from(team))[0]?.emptiedAt

    beforeEach(() =>
      db
        .update(membership)
        .set({ status: 'removed', removedAt: new Date() })
        .where(eq(membership.id, boss)),
    )

    it('admin first: the join finds the link revoked, and the team is marked empty', async () => {
      expect(await queued(lose, joining)).toEqual(['saved', 'saved'])
      expect(joined).toEqual({ outcome: 'revoked' })
      expect(await active()).toEqual([])
      expect(await emptiedAt()).toBeInstanceOf(Date)
    })

    it('join first: the admin is refused and stays, and the team is not marked empty', async () => {
      expect(await queued(join, lose)).toEqual(['saved', refusal])
      expect(await active()).toEqual([
        { userId: 'caller', role: 'admin' },
        { userId: 'joiner', role: 'member' },
      ])
      expect(await emptiedAt()).toBeNull()
    })
  })

  it.each(writes)('%s: a demotion waits until it commits', async (_, write) => {
    let demoted: Promise<string> | undefined
    await db.transaction(async (tx) => {
      await write(tx)
      demoted = outcome(demote())
      await waiting(1)
    })
    expect(await demoted).toBe('saved')
  })
})

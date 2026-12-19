import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FirstAdminRefused, bootstrapFirstAdmin } from '../../../server/cli/first-admin'
import { MEMBER_NAME_MAX, TEAM_NAME_MAX } from '../../../shared/contracts/common'
import { account, user } from '../../../server/db/schema/auth'
import { membership, team } from '../../../server/db/schema/team'
import { resolveMembership } from '../../../server/policies/membership'
import { AppError } from '../../../server/utils/errors'
import { dropDatabase } from '../db/drop-database'
import { databaseUrl } from '../db/test-database'

const shared = new pg.Pool({ connectionString: databaseUrl, max: 2 })
const db = drizzle(shared)
const run = Math.random().toString(36).slice(2, 8)
const ids = { active: `pol-a-${run}`, removed: `pol-r-${run}`, none: `pol-n-${run}`, team: '' }

const codeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => 'resolved',
    (e: unknown) => (e instanceof AppError ? e.code : String(e)),
  )

beforeAll(async () => {
  for (const id of Object.values(ids).filter(Boolean)) {
    await db.insert(user).values({ id, name: 'Player', email: `google-${id}@users.invalid` })
  }
  const [t] = await db
    .insert(team)
    .values({ name: `Policies ${run}` })
    .returning({ id: team.id })
  ids.team = t?.id ?? ''
  await db.insert(membership).values([
    { teamId: ids.team, userId: ids.active, displayName: 'Active', role: 'team_sharer' },
    {
      teamId: ids.team,
      userId: ids.removed,
      displayName: 'Removed',
      status: 'removed',
      removedAt: new Date(),
    },
  ])
})

afterAll(async () => {
  await db.execute(sql`DELETE FROM membership WHERE team_id = ${ids.team}`)
  await db.execute(sql`DELETE FROM team WHERE id = ${ids.team}`)
  await db.execute(sql`DELETE FROM "user" WHERE id LIKE ${`pol-%-${run}`}`)
  await shared.end()
})

describe('resolveMembership', () => {
  it('resolves an active member from the database', async () => {
    expect(await resolveMembership(db, { id: ids.active }, ids.team)).toMatchObject({
      teamId: ids.team,
      role: 'team_sharer',
      displayName: 'Active',
    })
  })

  it('rejects no user (unauthenticated), a removed member, a non-member, and no path team', async () => {
    expect(await codeOf(resolveMembership(db, null, ids.team))).toBe('unauthenticated')
    expect(await codeOf(resolveMembership(db, { id: ids.removed }, ids.team))).toBe(
      'access_removed',
    )
    expect(await codeOf(resolveMembership(db, { id: ids.none }, ids.team))).toBe('not_found')
    // No path team never falls back to one of the caller's memberships (#468).
    expect(await codeOf(resolveMembership(db, { id: ids.active }, ''))).toBe('not_found')
  })

  it('applies a removal on the very next call (nothing cached)', async () => {
    await db.execute(
      sql`UPDATE membership SET status = 'removed', removed_at = now() WHERE user_id = ${ids.active}`,
    )
    expect(await codeOf(resolveMembership(db, { id: ids.active }, ids.team))).toBe('access_removed')
    await db.execute(
      sql`UPDATE membership SET status = 'active', removed_at = NULL WHERE user_id = ${ids.active}`,
    )
  })
})

describe('resolveMembership with the path team (MULTI_TEAM §2)', () => {
  it('resolves only the path team; another or unknown team is the same 404; removed is 403', async () => {
    const [t2] = await db
      .insert(team)
      .values({ name: `Policies two ${run}` })
      .returning({ id: team.id })
    const other = t2?.id ?? ''
    try {
      // `active` is in both teams; `removed` is removed in the first and absent from the second.
      await db
        .insert(membership)
        .values({ teamId: other, userId: ids.active, displayName: 'Second', role: 'admin' })
      expect(await resolveMembership(db, { id: ids.active }, other)).toMatchObject({
        teamId: other,
        role: 'admin',
        displayName: 'Second',
      })
      expect(await resolveMembership(db, { id: ids.active }, ids.team)).toMatchObject({
        teamId: ids.team,
        displayName: 'Active',
      })
      const notFound = [other, randomUUID(), 'not-a-uuid'].map((t) =>
        resolveMembership(db, { id: ids.removed }, t).catch((e: AppError) => [e.code, e.message]),
      )
      const [a, b, c] = await Promise.all(notFound)
      expect(a).toEqual(['not_found', 'We can’t find that team.'])
      expect(b).toEqual(a)
      expect(c).toEqual(a)
      expect(await codeOf(resolveMembership(db, { id: ids.removed }, ids.team))).toBe(
        'access_removed',
      )
      expect(await codeOf(resolveMembership(db, null, ids.team))).toBe('unauthenticated')
    } finally {
      await db.execute(sql`DELETE FROM membership WHERE team_id = ${other}`)
      await db.execute(sql`DELETE FROM team WHERE id = ${other}`)
    }
  })
})

describe('first-admin bootstrap (on its own fresh database: it refuses once any member exists)', () => {
  const name = `bootstrap_${run}`
  let pool: pg.Pool
  let fresh: NodePgDatabase

  beforeAll(async () => {
    await db.execute(sql.raw(`CREATE DATABASE ${name}`))
    const url = new URL(databaseUrl)
    url.pathname = `/${name}`
    pool = new pg.Pool({ connectionString: url.toString(), max: 2 })
    fresh = drizzle(pool)
    await migrate(fresh, { migrationsFolder: 'db/migrations' })
    await fresh
      .insert(user)
      .values({ id: 'owner', name: 'Player', email: 'google-owner@users.invalid' })
    await fresh
      .insert(account)
      .values({ id: 'owner-acct', accountId: 'sub-owner', providerId: 'google', userId: 'owner' })
  })

  afterAll(async () => {
    await pool.end()
    await dropDatabase(db, name)
  })

  it('lets exactly one of two concurrent bootstraps succeed', async () => {
    await fresh
      .insert(user)
      .values({ id: 'racer', name: 'Player', email: 'google-racer@users.invalid' })
    await fresh
      .insert(account)
      .values({ id: 'racer-acct', accountId: 'sub-racer', providerId: 'google', userId: 'racer' })
    const attempt = () =>
      bootstrapFirstAdmin(fresh, {
        providerId: 'google',
        accountId: 'sub-racer',
        displayName: 'Racer',
        teamName: 'Race',
      })
    const results = await Promise.allSettled([attempt(), attempt()])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(await fresh.select().from(membership)).toHaveLength(1)
    // Reset for the sequential test below.
    await fresh.execute(sql`DELETE FROM membership`)
    await fresh.execute(sql`DELETE FROM team`)
  })

  it('refuses an identity that has not signed in, creating nothing', async () => {
    const attempt = bootstrapFirstAdmin(fresh, {
      providerId: 'discord',
      accountId: 'nobody',
      displayName: 'X',
      teamName: 'Y',
    })
    await expect(attempt).rejects.toThrow(/Sign in once first/)
    // The CLI prints only this class's messages (#499).
    await expect(attempt).rejects.toBeInstanceOf(FirstAdminRefused)
    expect((await fresh.execute(sql`SELECT count(*)::int AS n FROM team`)).rows[0]).toEqual({
      n: 0,
    })
  })

  it('refuses an empty or too-long display name or team name, creating nothing (#262)', async () => {
    const input = { providerId: 'google' as const, accountId: 'sub-owner' }
    for (const names of [
      { displayName: 'x'.repeat(MEMBER_NAME_MAX + 1), teamName: 'Team' },
      { displayName: 'Owner', teamName: 'x'.repeat(TEAM_NAME_MAX + 1) },
      { displayName: '   ', teamName: 'Team' },
      { displayName: 'Owner', teamName: '' },
    ]) {
      await expect(bootstrapFirstAdmin(fresh, { ...input, ...names })).rejects.toThrow(
        `Display name must be 1–${MEMBER_NAME_MAX} characters and team name 1–${TEAM_NAME_MAX}`,
      )
      await expect(bootstrapFirstAdmin(fresh, { ...input, ...names })).rejects.toBeInstanceOf(
        FirstAdminRefused,
      )
    }
    expect((await fresh.execute(sql`SELECT count(*)::int AS n FROM team`)).rows[0]).toEqual({
      n: 0,
    })
  })

  it('creates exactly one team and one admin, then refuses a second run without changes', async () => {
    const input = {
      providerId: 'google' as const,
      accountId: 'sub-owner',
      displayName: ' Owner ',
      teamName: 'Seed Team',
    }
    const created = await bootstrapFirstAdmin(fresh, input)
    const members = await fresh.select().from(membership)
    expect(members).toHaveLength(1)
    expect(members[0]).toMatchObject({
      id: created.membershipId,
      teamId: created.teamId,
      userId: 'owner',
      role: 'admin',
      status: 'active',
      displayName: 'Owner',
    })
    await expect(bootstrapFirstAdmin(fresh, { ...input, accountId: randomUUID() })).rejects.toThrow(
      /already has members/,
    )
    await expect(bootstrapFirstAdmin(fresh, input)).rejects.toThrow(/already has members/)
    await expect(bootstrapFirstAdmin(fresh, input)).rejects.toBeInstanceOf(FirstAdminRefused)
    expect(await fresh.select().from(membership)).toHaveLength(1)
    expect((await fresh.execute(sql`SELECT count(*)::int AS n FROM team`)).rows[0]).toEqual({
      n: 1,
    })
  })
})

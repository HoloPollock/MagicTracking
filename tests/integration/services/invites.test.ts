import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  INVITE_TOKEN_MAX,
  INVITE_TOKEN_MIN,
  INVITE_TOKEN_PATTERN,
} from '../../../shared/contracts/access'
import {
  createInviteResponseSchema,
  inviteListResponseSchema,
} from '../../../shared/contracts/team'
import { user } from '../../../server/db/schema/auth'
import { invite, membership, team } from '../../../server/db/schema/team'
import type { ResolvedMembership } from '../../../server/policies/membership'
import { previewInvite } from '../../../server/services/access'
import { createInvite, listInvites, revokeInvite } from '../../../server/services/invites'
import { AppError } from '../../../server/utils/errors'
import { databaseUrl } from '../db/test-database'

const pool = new pg.Pool({ connectionString: databaseUrl, max: 4 })
const db = drizzle(pool)
const run = Math.random().toString(36).slice(2, 8)
const teams = { a: randomUUID(), b: randomUUID() }
const m = { admin: randomUUID(), sharer: randomUUID(), sharer2: randomUUID(), member: randomUUID() }
const other = randomUUID()
const DAY = 24 * 60 * 60 * 1000

const viewer = (
  membershipId: string,
  role: ResolvedMembership['role'],
  teamId = teams.a,
): ResolvedMembership => ({ membershipId, teamId, role, displayName: 'Viewer' })
const admin = viewer(m.admin, 'admin')
const sharer = viewer(m.sharer, 'team_sharer')
const sharer2 = viewer(m.sharer2, 'team_sharer')
const member = viewer(m.member, 'member')
const outsider = viewer(other, 'admin', teams.b)

const code = (p: Promise<unknown>) =>
  p.then(
    () => 'resolved',
    (e: unknown) => (e instanceof AppError ? e.code : String(e)),
  )

beforeAll(async () => {
  const keys = ['admin', 'sharer', 'sharer2', 'member', 'other']
  await db.insert(user).values(
    keys.map((k) => ({
      id: `inv-${k}-${run}`,
      name: 'P',
      email: `inv-${k}-${run}@users.invalid`,
    })),
  )
  await db.insert(team).values([
    { id: teams.a, name: `Invites A ${run}` },
    { id: teams.b, name: `Invites B ${run}` },
  ])
  const row = (id: string, k: string, role: ResolvedMembership['role'], teamId = teams.a) => ({
    id,
    teamId,
    userId: `inv-${k}-${run}`,
    displayName: `Test ${k}`,
    role,
  })
  await db
    .insert(membership)
    .values([
      row(m.admin, 'admin', 'admin'),
      row(m.sharer, 'sharer', 'team_sharer'),
      row(m.sharer2, 'sharer2', 'team_sharer'),
      row(m.member, 'member', 'member'),
      row(other, 'other', 'admin', teams.b),
    ])
})

afterAll(async () => {
  for (const t of Object.values(teams)) {
    await db.execute(sql`DELETE FROM invite WHERE team_id = ${t}`)
    await db.execute(sql`DELETE FROM membership WHERE team_id = ${t}`)
    await db.execute(sql`DELETE FROM team WHERE id = ${t}`)
  }
  await db.execute(sql`DELETE FROM "user" WHERE id LIKE ${`inv-%-${run}`}`)
  await pool.end()
})

describe('createInvite', () => {
  it('seven days: expiresAt is 7 days after creation; the token works and is never stored', async () => {
    const now = new Date('2026-12-01T10:00:00.000Z')
    const created = createInviteResponseSchema.parse(
      await createInvite(db, sharer, { expiresIn: 'seven_days' }, now),
    )
    expect(created).toMatchObject({
      creator: { membershipId: m.sharer, displayName: 'Test sharer' },
      status: 'active',
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 7 * DAY).toISOString(),
      revokedAt: null,
    })
    expect(created.token.length).toBeGreaterThanOrEqual(INVITE_TOKEN_MIN)
    expect(created.token.length).toBeLessThanOrEqual(INVITE_TOKEN_MAX)
    expect(created.token).toMatch(INVITE_TOKEN_PATTERN)
    // Valid just before expiry, expired at it.
    const justBefore = new Date(now.getTime() + 7 * DAY - 1)
    expect(await previewInvite(db, created.token, justBefore)).toEqual({
      status: 'valid',
      teamName: `Invites A ${run}`,
    })
    expect(await previewInvite(db, created.token, new Date(now.getTime() + 7 * DAY))).toEqual({
      status: 'expired',
    })
    const { rows } = await db.execute(
      sql`SELECT row_to_json(i)::text AS j FROM invite i WHERE id = ${created.id}`,
    )
    expect(rows).toHaveLength(1)
    expect(String(rows[0]!.j)).not.toContain(created.token)
  })

  it('never: expiresAt is null, and each token is unique', async () => {
    const one = await createInvite(db, admin, { expiresIn: 'never' })
    const two = await createInvite(db, admin, { expiresIn: 'never' })
    expect(one.expiresAt).toBeNull()
    expect(one.token).not.toBe(two.token)
    const later = new Date(Date.now() + 3650 * DAY)
    expect((await previewInvite(db, one.token, later)).status).toBe('valid')
  })

  it('a member gets forbidden and creates no row', async () => {
    const before = await db.$count(invite)
    expect(await code(createInvite(db, member, { expiresIn: 'never' }))).toBe('forbidden')
    expect(await db.$count(invite)).toBe(before)
  })
})

describe('listInvites and revokeInvite', () => {
  it('admin sees all, a sharer sees own, a member is forbidden; newest first, no token or hash', async () => {
    const now = new Date('2026-11-01T00:00:00.000Z')
    const old = await createInvite(db, sharer2, { expiresIn: 'seven_days' }, now)
    const mine = await createInvite(db, sharer, { expiresIn: 'never' })
    const all = inviteListResponseSchema.parse(await listInvites(db, admin))
    const ids = all.invites.map((i) => i.id)
    expect(ids).toContain(old.id)
    expect(ids.indexOf(mine.id)).toBeLessThan(ids.indexOf(old.id))
    expect(all.invites.find((i) => i.id === old.id)?.status).toBe('expired')
    expect(JSON.stringify(all)).not.toContain(old.token)
    expect(JSON.stringify(all)).not.toContain(mine.token)
    expect(JSON.stringify(all)).not.toMatch(/[0-9a-f]{64}/)
    const own = await listInvites(db, sharer)
    expect(own.invites.every((i) => i.creator.membershipId === m.sharer)).toBe(true)
    expect(own.invites.map((i) => i.id)).toContain(mine.id)
    expect(await code(listInvites(db, member))).toBe('forbidden')
    expect((await listInvites(db, outsider)).invites).toEqual([])
  })

  it('revoke: own or admin; idempotent; the link stops working', async () => {
    const a = await createInvite(db, sharer, { expiresIn: 'never' })
    const b = await createInvite(db, sharer2, { expiresIn: 'never' })
    expect(await code(revokeInvite(db, sharer, b.id))).toBe('forbidden')
    expect(await code(revokeInvite(db, member, a.id))).toBe('forbidden')
    expect(await code(revokeInvite(db, outsider, a.id))).toBe('not_found')
    expect(await code(revokeInvite(db, admin, randomUUID()))).toBe('not_found')
    expect(await code(revokeInvite(db, admin, 'not-a-uuid'))).toBe('not_found')

    await revokeInvite(db, sharer, a.id)
    await revokeInvite(db, admin, b.id)
    const first = (await listInvites(db, admin)).invites.find((i) => i.id === a.id)
    expect(first).toMatchObject({ status: 'revoked' })
    expect(first?.revokedAt).not.toBeNull()
    await revokeInvite(db, admin, a.id)
    const again = (await listInvites(db, admin)).invites.find((i) => i.id === a.id)
    expect(again?.revokedAt).toBe(first?.revokedAt)
    expect(await previewInvite(db, a.token)).toEqual({ status: 'revoked' })
    expect(await previewInvite(db, b.token)).toEqual({ status: 'revoked' })
  })
})

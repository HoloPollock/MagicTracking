import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { user } from '../../../server/db/schema/auth'
import { invite, membership, team } from '../../../server/db/schema/team'
import { hashInviteToken, previewInvite, readAccess } from '../../../server/services/access'
import { databaseUrl } from '../db/test-database'

const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 })
const db = drizzle(pool)
const run = Math.random().toString(36).slice(2, 8)
const u = (k: string) => `acc-${k}-${run}`
const teams = { a: randomUUID(), b: randomUUID() }
const m = {
  sharer: randomUUID(),
  member: randomUUID(),
  gone: randomUUID(),
  removed: randomUUID(),
  both: randomUUID(),
}
const tok = (k: string) => `${k}-${run}-`.padEnd(40, 'x')

beforeAll(async () => {
  for (const k of ['sharer', 'member', 'gone', 'removed', 'both', 'never']) {
    await db
      .insert(user)
      .values({ id: u(k), name: 'Player', email: `google-${u(k)}@users.invalid` })
  }
  await db.insert(team).values([
    { id: teams.a, name: `Access A ${run}` },
    { id: teams.b, name: `Access B ${run}` },
  ])
  const removed = { status: 'removed', removedAt: new Date() }
  await db.insert(membership).values([
    { id: m.sharer, teamId: teams.a, userId: u('sharer'), displayName: 'S', role: 'team_sharer' },
    { id: m.member, teamId: teams.a, userId: u('member'), displayName: 'M' },
    { id: m.gone, teamId: teams.a, userId: u('gone'), displayName: 'G', role: 'admin', ...removed },
    { id: m.removed, teamId: teams.b, userId: u('removed'), displayName: 'R', ...removed },
    // Removed from team A, active in team B: active wins.
    { teamId: teams.a, userId: u('both'), displayName: 'B1', ...removed },
    { id: m.both, teamId: teams.b, userId: u('both'), displayName: 'B2' },
  ])
  const day = 86_400_000
  await db.insert(invite).values([
    {
      teamId: teams.a,
      creatorMembershipId: m.sharer,
      tokenHash: hashInviteToken(tok('valid')),
      expiresAt: new Date(Date.now() + day),
    },
    { teamId: teams.a, creatorMembershipId: m.sharer, tokenHash: hashInviteToken(tok('forever')) },
    {
      teamId: teams.a,
      creatorMembershipId: m.sharer,
      tokenHash: hashInviteToken(tok('expired')),
      expiresAt: new Date(Date.now() - day),
    },
    {
      teamId: teams.a,
      creatorMembershipId: m.sharer,
      tokenHash: hashInviteToken(tok('revoked')),
      revokedAt: new Date(),
    },
    // The creator was later demoted to member, or removed: their links stop working.
    { teamId: teams.a, creatorMembershipId: m.member, tokenHash: hashInviteToken(tok('demoted')) },
    { teamId: teams.a, creatorMembershipId: m.gone, tokenHash: hashInviteToken(tok('gone')) },
  ])
})

afterAll(async () => {
  for (const t of Object.values(teams)) {
    await db.execute(sql`DELETE FROM invite WHERE team_id = ${t}`)
    await db.execute(sql`DELETE FROM membership WHERE team_id = ${t}`)
    await db.execute(sql`DELETE FROM team WHERE id = ${t}`)
  }
  await db.execute(sql`DELETE FROM "user" WHERE id LIKE ${`acc-%-${run}`}`)
  await pool.end()
})

describe('readAccess', () => {
  it.each([
    ['member', { access: 'active', teamName: `Access A ${run}` }],
    ['removed', { access: 'removed', teamName: `Access B ${run}` }],
    ['both', { access: 'active', teamName: `Access B ${run}` }],
    ['never', { access: 'none', teamName: null }],
  ])('%s', async (k, expected) => {
    expect(await readAccess(db, u(k))).toEqual(expected)
  })
})

describe('previewInvite', () => {
  it.each([
    ['valid', { status: 'valid', teamName: `Access A ${run}` }],
    ['forever', { status: 'valid', teamName: `Access A ${run}` }],
    ['expired', { status: 'expired' }],
    ['revoked', { status: 'revoked' }],
    ['demoted', { status: 'revoked' }],
    ['gone', { status: 'revoked' }],
    ['unknown', { status: 'invalid' }],
  ])('%s link', async (k, expected) => {
    expect(await previewInvite(db, tok(k))).toEqual(expected)
  })

  it.each(['short', `${'a'.repeat(40)}=`, ''])('malformed token %j → invalid', async (t) => {
    expect(await previewInvite(db, t)).toEqual({ status: 'invalid' })
  })

  it('stores and matches only the hash, never the raw token', async () => {
    const { rows } = await db.execute(sql`SELECT 1 FROM invite WHERE token_hash = ${tok('valid')}`)
    expect(rows).toHaveLength(0)
    expect(hashInviteToken(tok('valid'))).toMatch(/^[0-9a-f]{64}$/)
  })
})

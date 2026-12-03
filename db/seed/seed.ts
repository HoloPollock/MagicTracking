import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { account, user } from '../../server/db/schema/auth'
import { archetype, deck } from '../../server/db/schema/catalog'
import { game, match } from '../../server/db/schema/matches'
import { membership, team } from '../../server/db/schema/team'
import { validateMatchResult } from '../../shared/domain/match-result'
import { ARCHETYPES, DECKS, MATCHES, PLAYERS, TEAM } from './data'

/**
 * The seed writes only synthetic data, and only to a database explicitly marked as dev. Checked
 * before any connection is opened.
 */
export function assertSeedAllowed(env: Record<string, string | undefined>): void {
  if (env.SEED_TARGET !== 'dev') {
    throw new Error('Refusing to seed: set SEED_TARGET=dev to confirm this is a dev database.')
  }
  if (env.VERCEL_ENV === 'production' || env.NODE_ENV === 'production') {
    throw new Error('Refusing to seed: this looks like production.')
  }
}

const byKey = <T extends { key: string }>(rows: T[], key: string): T => {
  const row = rows.find((r) => r.key === key)
  if (!row) throw new Error(`seed data: unknown key ${key}`)
  return row
}

/** Every seeded match with its outcome derived by the shared domain rules (never hand-written). */
export function seededMatches() {
  return MATCHES.map((m) => {
    const checked = validateMatchResult(m.result)
    if (!checked.ok)
      throw new Error(`seed match ${m.id} is invalid: ${JSON.stringify(checked.fieldErrors)}`)
    return { ...m, outcome: checked.outcome }
  })
}

/** Idempotent: fixed IDs plus ON CONFLICT DO NOTHING, all in one transaction. */
export async function seed(db: NodePgDatabase): Promise<void> {
  const matches = seededMatches()
  await db.transaction(async (tx) => {
    await tx.insert(team).values(TEAM).onConflictDoNothing()
    for (const p of PLAYERS) {
      // Synthetic identity only (BACKEND_ARCHITECTURE §6): no email, password, token, or profile.
      await tx
        .insert(user)
        .values({ id: p.userId, name: 'Player', email: `google-${p.userId}@users.invalid` })
        .onConflictDoNothing()
      await tx
        .insert(account)
        .values({
          id: `${p.userId}-account`,
          accountId: p.userId,
          providerId: 'google',
          userId: p.userId,
        })
        .onConflictDoNothing()
      await tx
        .insert(membership)
        .values({
          id: p.membershipId,
          teamId: TEAM.id,
          userId: p.userId,
          displayName: p.displayName,
          role: p.role,
          status: p.removed ? 'removed' : 'active',
          removedAt: p.removed ? sql`now()` : null,
        })
        .onConflictDoNothing()
    }
    // Canonical rows first, so aliases can reference them.
    for (const a of [...ARCHETYPES].sort(
      (x, y) => Number(x.key !== x.canonical) - Number(y.key !== y.canonical),
    )) {
      await tx
        .insert(archetype)
        .values({
          id: a.id,
          teamId: TEAM.id,
          format: a.format,
          displayName: a.name,
          normalizedName: a.name.trim().toLowerCase(),
          canonicalId: byKey(ARCHETYPES, a.canonical).id,
        })
        .onConflictDoNothing()
    }
    for (const d of DECKS) {
      const a = byKey(ARCHETYPES, d.archetype)
      await tx
        .insert(deck)
        .values({
          id: d.id,
          teamId: TEAM.id,
          ownerMembershipId: byKey(PLAYERS, d.owner).membershipId,
          name: d.name,
          format: a.format,
          archetypeId: a.id,
          archivedAt: d.archived ? sql`now()` : null,
        })
        .onConflictDoNothing()
    }
    for (const m of matches) {
      const d = byKey(DECKS, m.deck)
      const own = byKey(ARCHETYPES, d.archetype)
      await tx
        .insert(match)
        .values({
          id: m.id,
          teamId: TEAM.id,
          reporterMembershipId: byKey(PLAYERS, m.player).membershipId,
          deckId: d.id,
          format: own.format,
          ownArchetypeId: own.id,
          opponentStatus: m.opponent ? 'known' : 'unknown',
          opponentArchetypeId: m.opponent ? byKey(ARCHETYPES, m.opponent).id : null,
          entryMode: m.result.mode,
          outcome: m.outcome,
          note: null,
        })
        .onConflictDoNothing()
      if (m.result.mode === 'games') {
        await tx
          .insert(game)
          .values(m.result.games.map((result, i) => ({ matchId: m.id, ordinal: i + 1, result })))
          .onConflictDoNothing()
      }
    }
  })
}

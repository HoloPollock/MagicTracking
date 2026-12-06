import { and, asc, eq, exists, isNull, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { BootstrapResponse } from '../../shared/contracts/bootstrap'
import { FORMATS, type Format } from '../../shared/contracts/common'
import { FLAG_KEYS, type FlagKey } from '../../shared/flags'
import { archetype, deck, memberPreference } from '../db/schema/catalog'
import { match } from '../db/schema/matches'
import { team } from '../db/schema/team'
import type { ResolvedMembership } from '../policies/membership'
import { canGenerateInvite, canManageArchetypes, canManageMembers } from '../policies/permissions'

/**
 * `GET /bootstrap` for an already-resolved active membership (BACKEND_ARCHITECTURE §8). Every
 * query is scoped to the viewer's team and membership, so another team's rows cannot appear.
 * The reads are not one snapshot; the remembered deck always comes from the deck list just read,
 * so a concurrent archive can only make the response one request out of date.
 */
export async function readBootstrap(
  db: NodePgDatabase,
  viewer: ResolvedMembership,
): Promise<BootstrapResponse> {
  const rows = await db
    .select({
      id: deck.id,
      name: deck.name,
      format: deck.format,
      archetypeId: archetype.id,
      archetypeName: archetype.displayName,
      version: deck.version,
      hasMatches: exists(
        db
          .select({ one: sql`1` })
          .from(match)
          .where(eq(match.deckId, deck.id)),
      ),
    })
    .from(deck)
    .innerJoin(archetype, eq(archetype.id, deck.archetypeId))
    .where(
      and(
        eq(deck.teamId, viewer.teamId),
        eq(deck.ownerMembershipId, viewer.membershipId),
        isNull(deck.archivedAt),
      ),
    )
    .orderBy(asc(deck.name), asc(deck.id))

  const [preference] = await db
    .select({ lastDeckId: memberPreference.lastDeckId })
    .from(memberPreference)
    .where(eq(memberPreference.membershipId, viewer.membershipId))
  // Only one of the viewer's own active decks counts; archived, deleted, or foreign → null.
  const remembered = rows.find((d) => d.id === preference?.lastDeckId) ?? null

  const archetypes = remembered
    ? await db
        .select({
          id: archetype.id,
          format: archetype.format,
          displayName: archetype.displayName,
          canonicalId: archetype.canonicalId,
        })
        .from(archetype)
        .where(
          and(
            eq(archetype.teamId, viewer.teamId),
            eq(archetype.format, remembered.format),
            eq(archetype.canonicalId, archetype.id),
          ),
        )
        .orderBy(asc(archetype.displayName), asc(archetype.id))
    : []

  const [ownTeam] = await db
    .select({ name: team.name })
    .from(team)
    .where(eq(team.id, viewer.teamId))
  if (!ownTeam) throw new Error('membership without a team')

  return {
    viewer: {
      membershipId: viewer.membershipId,
      displayName: viewer.displayName,
      role: viewer.role,
    },
    team: { name: ownTeam.name },
    capabilities: {
      canInvite: canGenerateInvite(viewer),
      canManageMembers: canManageMembers(viewer),
      canManageArchetypes: canManageArchetypes(viewer),
    },
    formats: Object.entries(FORMATS).map(([key, label]) => ({ key: key as Format, label })),
    decks: rows.map((d) => ({
      id: d.id,
      name: d.name,
      format: d.format as Format,
      archetype: { id: d.archetypeId, displayName: d.archetypeName },
      owner: { membershipId: viewer.membershipId, displayName: viewer.displayName },
      archivedAt: null,
      hasMatches: d.hasMatches as boolean,
      version: d.version,
    })),
    rememberedDeckId: remembered?.id ?? null,
    archetypes: archetypes.map((a) => ({ ...a, format: a.format as Format })),
    // shortcut: all off until the feature_flag table lands (#283), which resolves real values.
    flags: Object.fromEntries(FLAG_KEYS.map((key) => [key, false])) as Record<FlagKey, boolean>,
  }
}

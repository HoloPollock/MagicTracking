import {
  createArchetypeResponseSchema,
  listArchetypesResponseSchema,
  type Archetype,
} from '../../shared/contracts/archetypes'
import type { Format } from '../../shared/contracts/common'
import { apiRequest, LOAD_TIMEOUT_MS, teamPath } from '../lib/api'
import { SAVE_TIMEOUT_MS } from './useMatchDraft'
import { onClearTeamState } from './useSession'

/** One catalog per format, kept for the visit (FRONTEND_ARCHITECTURE §4). */
const catalogs = new Map<Format, Archetype[]>()
const pending = new Map<Format, Promise<Archetype[]>>()
onClearTeamState(() => {
  catalogs.clear()
  pending.clear()
})

/** The bootstrap already carries one format's catalog; reuse it instead of fetching. */
export function seedCatalog(format: Format, archetypes: readonly Archetype[]) {
  if (!catalogs.has(format)) catalogs.set(format, [...archetypes])
}

/** A format's canonical archetypes; concurrent callers share one request. */
export function loadCatalog(format: Format): Promise<Archetype[]> {
  const cached = catalogs.get(format)
  if (cached) return Promise.resolve(cached)
  let request = pending.get(format)
  if (!request) {
    request = apiRequest(teamPath(`/archetypes?format=${format}`), {
      schema: listArchetypesResponseSchema,
      timeoutMs: LOAD_TIMEOUT_MS,
    })
      .then(({ archetypes }) => {
        // Skip the cache if private state was cleared (sign-out) while this was loading.
        if (pending.get(format) === request) catalogs.set(format, archetypes)
        return archetypes
      })
      .finally(() => {
        // A sign-out and a new load may have replaced this entry; only remove our own.
        if (pending.get(format) === request) pending.delete(format)
      })
    pending.set(format, request)
  }
  return request
}

/**
 * Creates an archetype for the whole team, or returns the existing one with the same name
 * (the server compares trimmed, lowercased names), and keeps the cached catalog in step.
 */
export async function createArchetype(
  format: Format,
  displayName: string,
): Promise<{ archetype: Archetype; created: boolean }> {
  const { archetype, created } = await apiRequest(teamPath('/archetypes'), {
    method: 'POST',
    body: { format, displayName },
    schema: createArchetypeResponseSchema,
    timeoutMs: SAVE_TIMEOUT_MS,
  })
  const catalog = catalogs.get(format)
  // A new array, so anything rendering the catalog sees the change.
  if (catalog && !catalog.some((a) => a.id === archetype.id)) {
    catalogs.set(format, [...catalog, archetype])
  }
  return { archetype, created }
}

/** After an admin rename or merge: the next logger visit re-reads this format's catalog. */
export function forgetCatalog(format: Format) {
  catalogs.delete(format)
  pending.delete(format)
}

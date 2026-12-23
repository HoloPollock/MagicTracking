import { onScopeDispose, ref, shallowRef } from 'vue'
import {
  adminArchetypeCatalogResponseSchema,
  ARCHETYPE_MERGE_FORMAT_MISMATCH,
  ARCHETYPE_MERGE_SELF,
  ARCHETYPE_MERGE_TARGET_ALIAS,
  ARCHETYPE_NAME_TAKEN,
  mergeArchetypeResponseSchema,
  renameArchetypeResponseSchema,
  type AdminArchetype,
} from '../../shared/contracts/archetypes'
import type { Format } from '../../shared/contracts/common'
import { ApiError, apiRequest, mayHaveSaved, teamPath } from '../lib/api'
import { forgetCatalog } from './useArchetypes'
import { SAVE_TIMEOUT_MS } from './useMatchDraft'
import { LOAD_TIMEOUT_MS } from './useResults'
import { onClearTeamState } from './useSession'

/** The contract's field-error codes this page explains; anything else is a generic failure. */
const KNOWN = [
  ARCHETYPE_NAME_TAKEN,
  ARCHETYPE_MERGE_FORMAT_MISMATCH,
  ARCHETYPE_MERGE_SELF,
  ARCHETYPE_MERGE_TARGET_ALIAS,
] as const
/** `invalid`: a field refusal this page has no message for; `failed`: anything else. */
export type ArchetypeProblem = (typeof KNOWN)[number] | 'invalid' | 'failed'
export type ArchetypeWriteResult = { ok: true } | { ok: false; problem: ArchetypeProblem }

/**
 * The admin archetypes page's one data owner (mockup 95-admin-archetypes): one format's admin
 * catalog, renames, and merges. Every write reloads the list and drops the logger's cached
 * catalog for that format. Page-scoped; the server refuses all of it for non-admins.
 */
export function useArchetypeAdmin(format: () => Format) {
  const archetypes = shallowRef<AdminArchetype[]>([])
  const status = ref<'loading' | 'ready' | 'failed'>('loading')
  /** A write saved, or may have, but the refresh after it failed, so the list on screen is out of date. */
  const stale = ref(false)
  let current: AbortController | null = null
  onScopeDispose(() => current?.abort())
  onScopeDispose(
    onClearTeamState(() => {
      current?.abort()
      archetypes.value = []
      status.value = 'loading'
      stale.value = false
    }),
  )

  const fetchList = async (of: Format, signal?: AbortSignal) => {
    const data = await apiRequest(teamPath(`/archetypes?format=${of}&view=admin`), {
      schema: adminArchetypeCatalogResponseSchema,
      ...(signal && { signal }),
      timeoutMs: LOAD_TIMEOUT_MS,
    })
    return data.archetypes
  }

  /**
   * A newer load (another format, or a write) cancels an older one. A refresh after a write keeps
   * the list on screen, so the row actions stay put and focus can return to them.
   */
  async function load(refresh = false) {
    current?.abort()
    const controller = (current = new AbortController())
    if (!refresh) {
      archetypes.value = []
      status.value = 'loading'
      stale.value = false
    }
    try {
      archetypes.value = await fetchList(format(), controller.signal)
      status.value = 'ready'
      stale.value = false
    } catch (error) {
      if (controller.signal.aborted) return
      if (!(error instanceof ApiError)) throw error
      // After a write, a list on screen stays rather than an error page.
      if (refresh) stale.value = true
      if (status.value !== 'ready') status.value = 'failed'
    }
  }

  /** `savedBefore` asks the server: whether a write refused as not found is one an earlier try saved. */
  async function write(
    /** The archetype's format, not the page's: Back can change that before or while this waits. */
    written: Format,
    send: () => Promise<unknown>,
    savedBefore?: () => Promise<boolean>,
  ): Promise<ArchetypeWriteResult> {
    try {
      await send()
    } catch (error) {
      if (!(error instanceof ApiError)) throw error
      const gone = savedBefore && error.code === 'not_found'
      if (!gone || !(await savedBefore())) {
        if (gone || mayHaveSaved(error)) {
          forgetCatalog(written)
          void load(true)
        }
        const codes = Object.values(error.fieldErrors ?? {}).flatMap((p) => p.map((x) => x.code))
        const problem =
          KNOWN.find((code) => codes.includes(code)) ?? (codes.length ? 'invalid' : 'failed')
        return { ok: false, problem }
      }
    }
    forgetCatalog(written)
    await load(true)
    return { ok: true }
  }

  const path = (archetype: Pick<AdminArchetype, 'id'>) =>
    teamPath(`/archetypes/${encodeURIComponent(archetype.id)}`)

  const rename = (archetype: Pick<AdminArchetype, 'id' | 'format'>, displayName: string) =>
    write(archetype.format, () =>
      apiRequest(path(archetype), {
        method: 'PATCH',
        body: { displayName },
        schema: renameArchetypeResponseSchema,
        timeoutMs: SAVE_TIMEOUT_MS,
      }),
    )

  const merge = (
    source: Pick<AdminArchetype, 'id' | 'format'>,
    target: Pick<AdminArchetype, 'id'>,
  ) =>
    write(
      source.format,
      () =>
        apiRequest(`${path(source)}/merge`, {
          method: 'POST',
          body: { targetId: target.id },
          schema: mergeArchetypeResponseSchema,
          timeoutMs: SAVE_TIMEOUT_MS,
        }),
      // A merged archetype is no longer found; its target lists it (#580). Its own format's list, as
      // Back can put another on the page (#581).
      () =>
        fetchList(source.format).then(
          (list) =>
            list.some((a) => a.id === target.id && a.aliases.some((x) => x.id === source.id)),
          () => false,
        ),
    )

  /** Merge targets: the other canonical archetypes in the source's format, which Back can take off screen. */
  const targetsFor = (source: Pick<AdminArchetype, 'id' | 'format'>) =>
    archetypes.value.filter((a) => a.id !== source.id && a.format === source.format)

  return { archetypes, status, stale, load, rename, merge, targetsFor }
}

import { onScopeDispose, ref, shallowRef } from 'vue'
import { z } from 'zod'
import type { Format } from '../../shared/contracts/common'
import {
  listSeasonsResponseSchema,
  SEASON_OVERLAP,
  seasonResponseSchema,
  timeZoneSettingSchema,
  type CreateSeasonRequest,
  type DeleteSeasonRequest,
  type EditSeasonRequest,
  type Season,
} from '../../shared/contracts/seasons'
import { ApiError, apiRequest, LOAD_TIMEOUT_MS, mayHaveSaved, teamPath } from '../lib/api'
import { latestFirst } from '../lib/seasonChanges'
import { SAVE_TIMEOUT_MS } from './useMatchDraft'

/** The server's words for a season that is already gone, for when a reload is what finds out. */
export const SEASON_GONE = 'We can’t find that season. It may have been deleted.'

export const isSeasonOverlap = (error: ApiError) =>
  Object.values(error.fieldErrors ?? {}).some((p) => p.some((x) => x.code === SEASON_OVERLAP))

type WriteResult<T> = { ok: true; value: T } | { ok: false; error: ApiError }

export function useSeasons() {
  const timeZone = ref<string | null>(null)
  const seasons = shallowRef<Season[]>([])
  const status = ref<'loading' | 'ready' | 'failed'>('loading')
  const stale = ref(false)
  let current: AbortController | null = null
  onScopeDispose(() => current?.abort())

  /** `error` is null when the load was cancelled. */
  async function load(): Promise<{ ok: true } | { ok: false; error: ApiError | null }> {
    current?.abort()
    const controller = (current = new AbortController())
    try {
      const data = await apiRequest(teamPath('/seasons'), {
        schema: listSeasonsResponseSchema,
        signal: controller.signal,
        timeoutMs: LOAD_TIMEOUT_MS,
      })
      timeZone.value = data.timeZone
      seasons.value = data.seasons
      status.value = 'ready'
      stale.value = false
      return { ok: true }
    } catch (error) {
      if (controller.signal.aborted) return { ok: false, error: null }
      if (!(error instanceof ApiError)) throw error
      if (status.value === 'ready') stale.value = true
      else status.value = 'failed'
      return { ok: false, error }
    }
  }

  const inFormat = (format: Format | null) =>
    latestFirst(seasons.value.filter((s) => s.format === format))

  const putTimeZone = async (chosen: string) => {
    const setting = await apiRequest(teamPath('/time-zone'), {
      method: 'PUT',
      body: { timeZone: chosen },
      schema: timeZoneSettingSchema,
      timeoutMs: SAVE_TIMEOUT_MS,
    })
    return setting.timeZone
  }

  /** An add got no answer, so the server may have the season, or may still save it. */
  let unanswered = false
  const added = (body: CreateSeasonRequest) =>
    inFormat(body.format).find(
      (s) =>
        s.name === body.name && s.startsOn === body.startsOn && s.endsOn === (body.endsOn ?? null),
    )

  async function add(
    body: CreateSeasonRequest,
    chosenTimeZone: string,
  ): Promise<{ ok: true; season: Season } | { ok: false; error: ApiError }> {
    try {
      if (!timeZone.value) {
        timeZone.value = await putTimeZone(chosenTimeZone)
      }
      const season = await apiRequest(teamPath('/seasons'), {
        method: 'POST',
        body,
        schema: seasonResponseSchema,
        timeoutMs: SAVE_TIMEOUT_MS,
      })
      seasons.value = [...seasons.value, season]
      await load()
      return { ok: true, season }
    } catch (error) {
      if (!(error instanceof ApiError)) throw error
      if (mayHaveSaved(error)) unanswered = true
      else if (!isSeasonOverlap(error)) return { ok: false, error }
      await load()
      const season = unanswered && added(body)
      return season ? { ok: true, season } : { ok: false, error }
    }
  }

  /**
   * `saved` reads the reloaded list: a write whose answer was lost may have saved, and then sending
   * it again is refused as stale.
   */
  async function write<T>(
    send: () => Promise<T>,
    saved: () => T | undefined,
  ): Promise<WriteResult<T>> {
    try {
      const value = await send()
      await load()
      return { ok: true, value }
    } catch (error) {
      if (!(error instanceof ApiError)) throw error
      const mayMatch = mayHaveSaved(error) || error.code === 'stale_edit'
      if (!mayMatch && error.code !== 'not_found' && !isSeasonOverlap(error))
        return { ok: false, error }
      const reloaded = await load()
      const value = reloaded.ok && mayMatch ? saved() : undefined
      return value === undefined ? { ok: false, error } : { ok: true, value }
    }
  }

  const seasonPath = ({ id }: Season) => teamPath(`/seasons/${encodeURIComponent(id)}`)

  const edit = (season: Season, body: Omit<EditSeasonRequest, 'version'>) =>
    write(
      async () => {
        const edited = await apiRequest(seasonPath(season), {
          method: 'PATCH',
          body: { ...body, version: season.version } satisfies EditSeasonRequest,
          schema: seasonResponseSchema,
          timeoutMs: SAVE_TIMEOUT_MS,
        })
        seasons.value = seasons.value.map((s) => (s.id === edited.id ? edited : s))
        return edited
      },
      () =>
        seasons.value.find(
          (s) =>
            s.id === season.id &&
            s.name === body.name &&
            s.startsOn === body.startsOn &&
            s.endsOn === body.endsOn,
        ),
    )

  const remove = (season: Season) =>
    write(
      async () => {
        await apiRequest(seasonPath(season), {
          method: 'DELETE',
          body: { version: season.version } satisfies DeleteSeasonRequest,
          schema: z.undefined(),
          timeoutMs: SAVE_TIMEOUT_MS,
        })
        seasons.value = seasons.value.filter((s) => s.id !== season.id)
        return season
      },
      () => (seasons.value.some((s) => s.id === season.id) ? undefined : season),
    )

  const setTimeZone = (chosen: string) =>
    write(
      async () => (timeZone.value = await putTimeZone(chosen)),
      () => (timeZone.value === chosen ? chosen : undefined),
    )

  return {
    timeZone,
    seasons,
    status,
    stale,
    load,
    inFormat,
    add,
    edit,
    remove,
    setTimeZone,
  }
}

export type Seasons = ReturnType<typeof useSeasons>

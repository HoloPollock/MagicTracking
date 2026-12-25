import { onScopeDispose, ref, shallowRef } from 'vue'
import type { Format } from '../../shared/contracts/common'
import {
  listSeasonsResponseSchema,
  SEASON_OVERLAP,
  seasonResponseSchema,
  timeZoneSettingSchema,
  type CreateSeasonRequest,
  type Season,
} from '../../shared/contracts/seasons'
import { ApiError, apiRequest, LOAD_TIMEOUT_MS, mayHaveSaved, teamPath } from '../lib/api'
import { SAVE_TIMEOUT_MS } from './useMatchDraft'

export const isSeasonOverlap = (error: ApiError) =>
  Object.values(error.fieldErrors ?? {}).some((p) => p.some((x) => x.code === SEASON_OVERLAP))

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
    seasons.value
      .filter((s) => s.format === format)
      .sort((a, b) => (a.startsOn < b.startsOn ? 1 : -1))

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
        const setting = await apiRequest(teamPath('/time-zone'), {
          method: 'PUT',
          body: { timeZone: chosenTimeZone },
          schema: timeZoneSettingSchema,
          timeoutMs: SAVE_TIMEOUT_MS,
        })
        timeZone.value = setting.timeZone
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

  return { timeZone, seasons, status, stale, load, inFormat, add }
}

export type Seasons = ReturnType<typeof useSeasons>

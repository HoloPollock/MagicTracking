import { computed, reactive, ref } from 'vue'
import { FORMATS, type Format } from '../../shared/contracts/common'
import type { FieldErrors } from '../../shared/contracts/errors'
import {
  createSeasonRequestSchema,
  SEASON_NAME_MAX,
  timeZoneSettingSchema,
  type CreateSeasonRequest,
} from '../../shared/contracts/seasons'
import { findSeasonOverlap } from '../../shared/domain/season-overlap'
import type { ApiError } from '../lib/api'
import { fieldErrorText, summarizeFields } from '../lib/errorText'
import { browserTimeZone, dayBefore, formatDay, formatDays, todayIn } from '../lib/seasonDates'
import { isSeasonOverlap, type Seasons } from './useSeasons'

export type SeasonField = 'format' | 'name' | 'startsOn' | 'endsOn' | 'timeZone'
type Errors = Partial<Record<SeasonField, string>>

const FIELDS: SeasonField[] = ['format', 'name', 'startsOn', 'endsOn', 'timeZone']
const NO_NAME = 'Give the season a name.'
const NO_FIRST_DAY = 'Choose the first day.'
const BAD_LAST_DAY = 'Finish the last day, or leave it empty.'

/** Draft and checks for the New season sheet (mockup 641). The server re-validates everything. */
export function useSeasonForm({ timeZone, inFormat }: Pick<Seasons, 'timeZone' | 'inFormat'>) {
  const ownTimeZone = browserTimeZone()
  const draft = reactive({
    format: null as Format | null,
    name: '',
    startsOn: '',
    endsOn: '',
    timeZone: ownTimeZone,
  })
  const errors = ref<Errors>({})
  const dirty = computed(
    () =>
      !!(draft.format || draft.name || draft.startsOn || draft.endsOn) ||
      draft.timeZone !== ownTimeZone,
  )

  const entered = () => ({
    format: draft.format,
    name: draft.name,
    startsOn: draft.startsOn,
    endsOn: draft.endsOn || null,
  })

  /** The request, or null with every field's error set. `lastDayUnfinished`: typed only in part. */
  function validate(lastDayUnfinished: boolean): CreateSeasonRequest | null {
    const values = entered()
    const parsed = createSeasonRequestSchema.safeParse(values)
    // Zod compares the two days only once every field parses, so ask again with the others valid.
    const days = createSeasonRequestSchema.safeParse({ ...values, format: 'modern', name: 'x' })
    const next: Errors = {}
    for (const issue of [...(parsed.error?.issues ?? []), ...(days.error?.issues ?? [])]) {
      const field = issue.path[0] as SeasonField
      if (field === 'format') next.format = 'Choose a format.'
      else if (field === 'startsOn') next.startsOn = NO_FIRST_DAY
      else if (field === 'endsOn') {
        next.endsOn =
          issue.code === 'custom' && !next.startsOn
            ? `Choose ${formatDay(draft.startsOn)} or later, or leave it empty.`
            : BAD_LAST_DAY
      } else if (issue.code === 'too_small') next.name = NO_NAME
      else if (issue.code === 'too_big') next.name = `Use ${SEASON_NAME_MAX} characters or fewer.`
      else next.name ??= issue.message
    }
    if (lastDayUnfinished) next.endsOn = BAD_LAST_DAY
    if (!timeZone.value && !timeZoneSettingSchema.safeParse({ timeZone: draft.timeZone }).success)
      next.timeZone = 'Choose a timezone.'
    errors.value = next
    return parsed.success && Object.keys(next).length === 0 ? parsed.data : null
  }

  /** Whether the dates meet a season in the list; if so, the field to change says which. */
  function overlaps(): boolean {
    const dates = entered()
    const overlap = findSeasonOverlap(dates, inFormat(draft.format))
    if (!overlap) return false
    const { name, startsOn, lastDay } = overlap.season
    errors.value =
      overlap.field === 'endsOn'
        ? {
            endsOn: `${name} starts on ${formatDay(startsOn)}. Choose an earlier last day, or leave it empty.`,
          }
        : {
            startsOn:
              startsOn === dates.startsOn
                ? `${name} already starts on this day. Choose another first day.`
                : `${name} already covers this day. It runs ${formatDays(startsOn, lastDay!)}. Choose a day after that, or change ${name} first.`,
          }
    return true
  }

  /** What adding this season does to matches already logged, or null when it starts today or later. */
  function pastEffect({ format, name, startsOn, endsOn }: CreateSeasonRequest): string | null {
    const today = todayIn(timeZone.value ?? draft.timeZone)
    if (startsOn >= today) return null
    const seasons = inFormat(format)
    const next = seasons.filter((s) => s.startsOn > startsOn).at(-1)
    const previous = seasons.find((s) => s.startsOn < startsOn)
    const [lastDay] = [endsOn, next && dayBefore(next.startsOn)].filter((d) => !!d).sort()
    const when =
      lastDay && lastDay < today ? `from then through ${formatDay(lastDay)}` : 'since then'
    const cut =
      previous && previous.endsOn === null
        ? `, and ${previous.name} will end on ${formatDay(dayBefore(startsOn))}`
        : ''
    return `${name} starts on ${formatDay(startsOn)}. ${FORMATS[format]} matches logged ${when} move into it${cut}.`
  }

  /** Puts a refusal next to its field, and says whether it could. The list is already reloaded. */
  function applyRefusal(error: ApiError): boolean {
    const refused: FieldErrors = error.fieldErrors ?? {}
    if (isSeasonOverlap(error) && overlaps()) return true
    errors.value = Object.fromEntries(
      FIELDS.flatMap((field) => {
        const problem = refused[field]?.[0]
        if (!problem) return []
        return [
          [
            field,
            isSeasonOverlap(error)
              ? 'These dates overlap another season. Check the dates and try again.'
              : fieldErrorText(problem),
          ],
        ]
      }),
    )
    return Object.keys(errors.value).length > 0
  }

  const summary = computed(() => {
    const asks: Record<SeasonField, string> = {
      format: 'choose a format',
      name: errors.value.name === NO_NAME ? 'name the season' : 'change the name',
      startsOn: `${errors.value.startsOn === NO_FIRST_DAY ? 'choose' : 'change'} the first day`,
      endsOn: 'change the last day',
      timeZone: 'choose a timezone',
    }
    const wrong = FIELDS.filter((field) => errors.value[field])
    return wrong.length ? summarizeFields(wrong.map((field) => asks[field])) : null
  })

  return {
    draft,
    errors,
    dirty,
    summary,
    ownTimeZone,
    validate,
    overlaps,
    pastEffect,
    applyRefusal,
  }
}

import {
  listSeasonsResponseSchema,
  seasonSchema,
  type ListSeasonsResponse,
  type Season,
} from '../../shared/contracts/seasons'

export const buildSeason = (over: Partial<Season> = {}): Season =>
  seasonSchema.parse({
    id: '5ea50000-0000-4000-8000-000000000001',
    format: 'modern',
    name: 'Spring',
    startsOn: '2027-03-01',
    endsOn: '2027-04-30',
    lastDay: '2027-04-30',
    status: 'running',
    version: 0,
    ...over,
  } satisfies Season)

export const buildSeasonList = (over: Partial<ListSeasonsResponse> = {}): ListSeasonsResponse =>
  listSeasonsResponseSchema.parse({
    timeZone: 'America/Vancouver',
    seasons: [],
    ...over,
  } satisfies ListSeasonsResponse)

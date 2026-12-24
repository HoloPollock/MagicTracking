import {
  listedMatchSchema,
  matchListResponseSchema,
  matchSchema,
  type ListedMatch,
  type Match,
  type MatchListResponse,
} from '../../shared/contracts/matches'

/** A match as `POST /matches` returns it: Sam's 2–1 win against an Unknown archetype. */
export const buildMatch = (over: Partial<Match> = {}): Match =>
  matchSchema.parse({
    id: 'x1',
    reporter: { membershipId: '11111111-1111-4111-8111-111111111111', displayName: 'Sam' },
    deck: { id: 'd1', name: 'Rakdos Midrange' },
    format: 'pioneer',
    ownArchetype: { id: 'a1', displayName: 'Rakdos Midrange' },
    opponent: { kind: 'unknown' },
    mode: 'games',
    games: ['W', 'L', 'W'],
    outcome: 'W',
    note: null,
    opponentMember: null,
    loggedAt: '2026-12-02T20:10:00.000Z',
    updatedAt: '2026-12-02T20:10:00.000Z',
    version: 1,
    ...over,
  } satisfies Match)

/** `GET /matches/:id`, and one item of `GET /matches`: the viewer's own unless `isOwn` is false. */
export const buildListedMatch = ({
  isOwn = true,
  ...over
}: Partial<ListedMatch> = {}): ListedMatch =>
  listedMatchSchema.parse({ ...buildMatch(over), isOwn } satisfies ListedMatch)

/** `GET /matches`: an empty last page. */
export const buildMatchList = (over: Partial<MatchListResponse> = {}): MatchListResponse =>
  matchListResponseSchema.parse({
    items: [],
    nextCursor: null,
    ...over,
  } satisfies MatchListResponse)

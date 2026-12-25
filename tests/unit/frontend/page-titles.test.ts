// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, type RouteRecordRaw } from 'vue-router'
import { resetSessionForTests } from '../../../src/composables/useSession'
import { reportAuthFailure } from '../../../src/lib/api'
import { createAppRouter, routes } from '../../../src/router'
import { installSessionGuards } from '../../../src/router/guards'
import { bootstrapFixture, TEAM_API, TEST_TEAM_ID, teamRoute } from './session-fixture'

const OTHER = '00000000-0000-4000-8000-0000000000bb'
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const apiError = (status: number, code: string) =>
  json(status, { error: { code, message: 'x', requestId: 'r' } })
const notFound = () => apiError(404, 'not_found')
const removed = () => apiError(403, 'access_removed')

/** Opens `path`. The test team's bootstrap answers `boot()`; every other team's works. */
async function open(path: string, boot = () => json(200, bootstrapFixture)) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url === `${TEAM_API}/bootstrap` ? boot() : json(200, bootstrapFixture),
    ),
  )
  const router = createAppRouter(createMemoryHistory())
  installSessionGuards(router)
  await router.push(path)
  return router
}

beforeEach(() => {
  resetSessionForTests()
  document.title = ''
})
afterEach(() => vi.unstubAllGlobals())

describe('browser titles', () => {
  it('every route a person can stay on has a title', () => {
    const all = (list: RouteRecordRaw[]): RouteRecordRaw[] =>
      list.flatMap((r) => [r, ...all(r.children ?? [])])
    const pages = all(routes).filter((r) => r.component && !r.meta?.landing)
    expect(pages.length).toBeGreaterThan(0)
    expect(pages.filter((r) => !r.meta?.title).map((r) => r.name)).toEqual([])
  })

  it.each([
    [teamRoute('/'), 'Log a match'],
    [teamRoute('/results'), 'Results'],
    [teamRoute('/matches/m1'), 'Match details'],
    [teamRoute('/decks'), 'Decks'],
    [teamRoute('/team'), 'Team'],
    [teamRoute('/admin/archetypes'), 'Archetypes'],
    [teamRoute('/no/such/page'), 'Page not found'],
    ['/teams/new', 'Create a team'],
    ['/access-required', 'Team access needed'],
    ['/no/such/page', 'Page not found'],
  ])('%s is "%s"', async (path, title) => {
    await open(path)
    expect(document.title).toBe(`${title} · MagicTracking`)
  })

  it.each([
    ["a team that can't be found", notFound, 'Team not found'],
    ['a team the viewer was removed from', removed, 'No longer on this team'],
  ])('names %s, then the working team opened from it', async (_, boot, title) => {
    const router = await open(teamRoute('/results'), boot)
    expect(document.title).toBe(`${title} · MagicTracking`)
    await router.push(`/t/${OTHER}`)
    expect(document.title).toBe('Log a match · MagicTracking')
    await router.push(teamRoute('/decks'))
    expect(document.title).toBe(`${title} · MagicTracking`)
  })

  it('keeps the page title on a public page opened from an unavailable team', async () => {
    const router = await open(teamRoute('/results'), notFound)
    await router.push('/privacy')
    expect(document.title).toBe('Privacy · MagicTracking')
  })

  it('updates in place when the viewer is removed while on a page', async () => {
    await open(teamRoute('/results'))
    reportAuthFailure('access_removed', TEST_TEAM_ID)
    expect(document.title).toBe('No longer on this team · MagicTracking')
  })

  it('leaves the title of a public page alone when a team answers late that access was removed', async () => {
    const router = await open(teamRoute('/results'))
    await router.push('/join')
    document.title = 'Join Team Thursday · MagicTracking'
    reportAuthFailure('access_removed', TEST_TEAM_ID)
    expect(document.title).toBe('Join Team Thursday · MagicTracking')
  })

  it("keeps a page's own title when leaving it is cancelled", async () => {
    const router = await open('/join')
    document.title = 'Join Team Thursday · MagicTracking'
    router.beforeEach(() => false)
    await router.push('/privacy')
    expect(router.currentRoute.value.name).toBe('join')
    expect(document.title).toBe('Join Team Thursday · MagicTracking')
  })
})
